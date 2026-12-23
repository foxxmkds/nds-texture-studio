export class RomError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RomError'
  }
}

/** The whole ROM is refused: it asks for far more memory or work than any real game. */
export class RomLimitError extends RomError {}

export type RomFile = { path: string; bytes: Uint8Array }
export type Skipped = { path: string; reason: string }
export type RomContents = { code: string; title: string; program: Uint8Array; files: RomFile[]; skipped: Skipped[] }

const DEFAULT_LZ_LIMIT = 16 * 1024 * 1024
const MAX_EXPANDED = 512 * 1024 * 1024
const MAX_DEPTH = 6
const MAX_ENTRIES = 200_000
const MAX_PATH = 512
/** Real files have one to four sections. */
export const MAX_SECTIONS = 16
const MAX_PROGRAM = 16 * 1024 * 1024

export class Reader {
  readonly bytes: Uint8Array
  readonly view: DataView
  readonly size: number

  constructor(bytes: Uint8Array) {
    this.bytes = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    this.size = bytes.byteLength
  }

  private check(offset: number, length: number) {
    if (
      !Number.isSafeInteger(offset) ||
      !Number.isSafeInteger(length) ||
      offset < 0 ||
      length < 0 ||
      offset > this.size ||
      length > this.size - offset
    ) {
      throw new RomError('Unexpected end of file.')
    }
  }

  u8(offset: number): number {
    this.check(offset, 1)
    return this.bytes[offset]
  }

  u16(offset: number): number {
    this.check(offset, 2)
    return this.view.getUint16(offset, true)
  }

  u32(offset: number): number {
    this.check(offset, 4)
    return this.view.getUint32(offset, true)
  }

  slice(offset: number, length: number): Uint8Array {
    this.check(offset, length)
    return this.bytes.subarray(offset, offset + length)
  }

  text(offset: number, length: number): string {
    const chunk = this.slice(offset, length)
    let out = ''
    for (let i = 0; i < chunk.length; i++) out += String.fromCharCode(chunk[i])
    return out
  }
}

/** Walks an LZ10/LZ11 stream. Without `out` it only checks the stream, which costs no more than reading the input. */
function walkLz(bytes: Uint8Array, size: number, out?: Uint8Array) {
  const type = bytes[0]
  let p = 4
  let q = 0
  const next = () => {
    if (p >= bytes.length) throw new RomError('LZ stream is truncated.')
    return bytes[p++]
  }

  while (q < size) {
    const flags = next()
    for (let bit = 7; bit >= 0 && q < size; bit--) {
      const a = next()
      if (!((flags >>> bit) & 1)) {
        if (out) out[q] = a
        q++
        continue
      }

      let len = (a >>> 4) + (type === 0x10 ? 3 : 1)
      let high = a
      if (type === 0x11 && a >>> 4 === 0) {
        high = next()
        len = (((a & 0x0f) << 4) | (high >>> 4)) + 0x11
      } else if (type === 0x11 && a >>> 4 === 1) {
        const c = next()
        high = next()
        len = (((a & 0x0f) << 12) | (c << 4) | (high >>> 4)) + 0x111
      }
      const dist = (((high & 0x0f) << 8) | next()) + 1

      if (dist > q) throw new RomError('LZ backreference points before the start of output.')
      if (q + len > size) throw new RomError('LZ backreference writes past the declared output size.')
      if (out) for (let k = q; k < q + len; k++) out[k] = out[k - dist]
      q += len
    }
  }
}

/** Decompresses LZ10 or LZ11. `accept` sees the output size after the stream is checked and before memory is used. */
export function lz(bytes: Uint8Array, limit = DEFAULT_LZ_LIMIT, accept?: (size: number) => void): Uint8Array {
  if (bytes.length < 4) throw new RomError('LZ data is truncated.')
  if (bytes[0] !== 0x10 && bytes[0] !== 0x11) throw new RomError('Unsupported LZ compression type.')
  const size = bytes[1] | (bytes[2] << 8) | (bytes[3] << 16)
  if (size === 0) throw new RomError('LZ header declares an empty output.')
  if (!(size <= limit)) throw new RomError('Decompressed file exceeds the size limit.')
  walkLz(bytes, size)
  accept?.(size)
  const out = new Uint8Array(size)
  walkLz(bytes, size, out)
  return out
}

/** The main program. Most games store it compressed from the end backwards; anything else is returned as it is. */
export function unpackProgram(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 8) return bytes
  const r = new Reader(bytes)
  const sizes = r.u32(bytes.length - 8)
  const packed = sizes & 0xffffff
  const footer = sizes >>> 24
  const total = bytes.length + r.u32(bytes.length - 4)
  if (footer < 8 || packed <= footer || packed > bytes.length || total === bytes.length || total > MAX_PROGRAM)
    return bytes

  const out = new Uint8Array(total)
  out.set(bytes)
  const start = bytes.length - packed
  let p = bytes.length - footer
  let q = total
  while (p > start) {
    const flags = bytes[--p]
    for (let bit = 7; bit >= 0 && p > start; bit--) {
      if (!((flags >>> bit) & 1)) {
        if (q <= start) return bytes
        out[--q] = bytes[--p]
        continue
      }
      if (p - 2 < start) return bytes
      const a = bytes[--p]
      const dist = (((a & 0x0f) << 8) | bytes[--p]) + 3
      const len = (a >>> 4) + 3
      if (q + dist > total || q - len < start) return bytes
      for (let k = 0; k < len; k++) {
        q--
        out[q] = out[q + dist]
      }
    }
  }
  return q === start ? out : bytes
}

function parseFnt(fnt: Reader, count: () => void): Map<number, string> {
  if (fnt.size < 8) throw new RomError('The ROM file name table is truncated.')
  const dirCount = fnt.u16(6)
  if (dirCount === 0 || dirCount * 8 > fnt.size)
    throw new RomError('The ROM file name table directory table is damaged.')

  const names = new Map<number, string>()
  const visited = new Set<number>()
  const stack: Array<[number, string]> = [[0xf000, '']]

  while (stack.length > 0) {
    const [dirId, prefix] = stack.pop()!
    if (dirId < 0xf000 || dirId >= 0xf000 + dirCount)
      throw new RomError('The ROM file name table has an invalid directory reference.')
    if (visited.has(dirId))
      throw new RomError('The ROM file name table contains a directory loop.')
    visited.add(dirId)

    const entryOff = (dirId - 0xf000) * 8
    let pos = fnt.u32(entryOff)
    if (pos < dirCount * 8 || pos >= fnt.size)
      throw new RomError('The ROM file name table has an out-of-range directory offset.')
    let fileId = fnt.u16(entryOff + 4)

    while (true) {
      const tag = fnt.u8(pos++)
      if (tag === 0) break
      count()
      const len = tag & 0x7f
      if (prefix.length + len > MAX_PATH) throw new RomError('The ROM file name table contains a path that is too long.')
      if (len === 0) throw new RomError('The ROM file name table contains an empty name.')
      const name = fnt.text(pos, len)
      pos += len
      if (tag & 0x80) {
        const subId = fnt.u16(pos)
        pos += 2
        stack.push([subId, prefix + name + '/'])
      } else {
        if (fileId > 0xffff) throw new RomError('The ROM file name table has an invalid file ID.')
        names.set(fileId++, prefix + name)
      }
    }
  }

  return names
}

function parseNarc(bytes: Uint8Array): { btaf: Reader; btnf?: Reader; gmif: Reader } {
  const r = new Reader(bytes)
  const headerSize = r.u16(0x0c)
  const blockCount = r.u16(0x0e)
  if (headerSize < 16 || headerSize > r.size || blockCount < 2 || blockCount > MAX_SECTIONS)
    throw new RomError('NARC archive header is damaged.')

  const sections = new Map<string, Reader>()
  let pos = headerSize
  for (let i = 0; i < blockCount; i++) {
    const magic = r.text(pos, 4)
    const size = r.u32(pos + 4)
    if (size < 8 || size > r.size - pos)
      throw new RomError('NARC archive section is truncated.')
    if (sections.has(magic)) throw new RomError(`NARC archive contains duplicate ${magic} section.`)
    sections.set(magic, new Reader(r.slice(pos + 8, size - 8)))
    pos += size
  }

  const btaf = sections.get('BTAF')
  const gmif = sections.get('GMIF')
  if (!btaf || !gmif) throw new RomError('NARC archive is missing required sections.')
  return { btaf, btnf: sections.get('BTNF'), gmif }
}

export function readRom(bytes: Uint8Array): RomContents {
  const r = new Reader(bytes)
  if (r.size < 0x60) throw new RomError('This file is too small to be a Nintendo DS ROM.')

  const title = r.text(0x00, 12).split('\0')[0]
  const code = r.text(0x0c, 4).split('\0')[0]
  const fntOff = r.u32(0x40)
  const fntSize = r.u32(0x44)
  const fatOff = r.u32(0x48)
  const fatSize = r.u32(0x4c)

  if (fntSize < 8 || fntOff < 0x60 || fntOff > r.size || fntSize > r.size - fntOff)
    throw new RomError('The ROM file name table is missing or damaged.')
  if (fatSize < 8 || fatSize % 8 !== 0 || fatOff < 0x60 || fatOff > r.size || fatSize > r.size - fatOff)
    throw new RomError('The ROM file allocation table is missing or damaged.')

  const fatCount = fatSize / 8
  const overlayIds = new Set<number>()
  for (const [offPos, sizePos] of [[0x50, 0x54], [0x58, 0x5c]] as const) {
    const ovOff = r.u32(offPos)
    const ovSize = r.u32(sizePos)
    if (ovSize === 0) continue
    if (ovOff < 0x60 || ovSize % 32 !== 0 || ovOff > r.size || ovSize > r.size - ovOff)
      throw new RomError('The ROM overlay table is damaged.')
    const ov = new Reader(r.slice(ovOff, ovSize))
    for (let i = 0; i < ovSize; i += 32) {
      const id = ov.u32(i + 24)
      if (id < fatCount) overlayIds.add(id)
    }
  }

  let entries = 0
  // One count for names, files and skipped entries. A real game has a few thousand.
  function countEntry() {
    if (++entries > MAX_ENTRIES) throw new RomLimitError('This ROM lists far more files than a real game.')
  }

  const names = parseFnt(new Reader(r.slice(fntOff, fntSize)), countEntry)
  const fat = new Reader(r.slice(fatOff, fatSize))
  for (const fileId of names.keys()) {
    if (fileId >= fatCount)
      throw new RomError('The ROM file name table references files outside the allocation table.')
  }

  const files: RomFile[] = []
  const skipped: Skipped[] = []
  let expanded = 0
  let raw = 0

  function addExpanded(amount: number) {
    expanded += amount
    if (expanded > MAX_EXPANDED)
      throw new RomLimitError('Decompressed ROM files exceed the 512 MiB limit.')
  }

  function visit(path: string, data: Uint8Array, depth: number) {
    countEntry()
    if (
      depth < MAX_DEPTH &&
      data.length >= 16 &&
      data[0] === 0x4e && data[1] === 0x41 && data[2] === 0x52 && data[3] === 0x43
    ) {
      let parsed: { btaf: Reader; gmif: Reader; memberNames: Map<number, string>; count: number }
      try {
        const narc = parseNarc(data)
        if (narc.btaf.size < 4) throw new RomError('NARC file allocation table is truncated.')
        const count = narc.btaf.u16(0)
        if (4 + count * 8 > narc.btaf.size)
          throw new RomError('NARC file allocation table is truncated.')
        // Nameless NARCs store an 8-byte BTNF with subtable offset 4 (or no subtable bytes).
        const hasNames = narc.btnf !== undefined && narc.btnf.size > 8 && narc.btnf.u32(0) >= 8
        const memberNames = hasNames ? parseFnt(narc.btnf!, countEntry) : new Map<number, string>()
        parsed = { btaf: narc.btaf, gmif: narc.gmif, memberNames, count }
      } catch (err) {
        if (!(err instanceof RomError) || err instanceof RomLimitError) throw err
        skipped.push({ path, reason: err.message })
        return
      }
      const { btaf, gmif, memberNames, count } = parsed

      let seenInNarc = 0
      for (let i = 0; i < count; i++) {
        const start = btaf.u32(4 + 8 * i)
        const end = btaf.u32(8 + 8 * i)
        const memberPath = `${path}#${memberNames.get(i) ?? i}`
        const outside = end < start || end > gmif.size
        if (outside || memberPath.length > MAX_PATH) {
          countEntry()
          skipped.push({ path: memberPath, reason: outside ? 'Archive member offset is out of bounds.' : 'Path is too long.' })
          continue
        }
        const len = end - start
        const prev = seenInNarc
        seenInNarc += len
        if (seenInNarc > gmif.size) addExpanded(seenInNarc - Math.max(prev, gmif.size))
        visit(memberPath, gmif.slice(start, len), depth + 1)
      }
      return
    }

    if (depth < MAX_DEPTH && data.length >= 4 && (data[0] === 0x10 || data[0] === 0x11)) {
      let decoded: Uint8Array | undefined
      try {
        decoded = lz(data, DEFAULT_LZ_LIMIT, addExpanded)
      } catch (err) {
        // Many plain files start with 0x10 or 0x11. They stay as they are.
        if (!(err instanceof RomError) || err instanceof RomLimitError) throw err
      }
      if (decoded !== undefined) {
        visit(path, decoded, depth + 1)
        return
      }
    }

    files.push({ path, bytes: data })
  }

  for (let i = 0; i < fatCount; i++) {
    if (overlayIds.has(i)) continue
    const start = fat.u32(8 * i)
    const end = fat.u32(8 * i + 4)
    const path = names.get(i) ?? `file${i}`
    if (end < start || end > r.size) {
      countEntry()
      skipped.push({ path, reason: 'File range in allocation table is out of bounds.' })
      continue
    }
    if (start === end && !names.has(i)) continue
    // Files that do not overlap add up to at most the ROM size, so only the excess counts as expansion.
    const len = end - start
    const before = raw
    raw += len
    if (raw > r.size) addExpanded(raw - Math.max(before, r.size))
    visit(path, r.slice(start, len), 0)
  }

  const programOff = r.u32(0x20)
  const programSize = r.u32(0x2c)
  const hasProgram = programOff <= r.size && programSize <= r.size - programOff
  const program = hasProgram ? unpackProgram(r.slice(programOff, programSize)) : new Uint8Array(0)

  return { code, title, program, files, skipped }
}
