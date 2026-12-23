import { makeKey, type Pixels } from './pack.ts'
import { MAX_SECTIONS, Reader, RomError, RomLimitError, type RomFile, type Skipped } from './rom.ts'

export type Wrap = 'clamp' | 'mirror' | 'repeat'
export type Pairing = 'model' | 'animation' | 'particle' | 'only-palette' | 'name' | 'direct' | 'recolour'
export type RomTexture = {
  key: string
  name: string
  source: Pixels
  groups: string[]
  wrap: { x: Wrap; y: Wrap }
  pairing: Pairing
}

/** A palette the game swaps in at run time. `opaque` draws colour 0 instead of leaving it transparent. */
export type Variant = { palette: Uint8Array; opaque?: boolean }
export type Variants = (path: string, name: string, palette: Uint8Array) => Variant[]

// Mario Kart DS needs 8 million pixels and about 60,000 references.
const MAX_TEXTURES = 8192
const MAX_PIXELS = 64 * 1024 * 1024
const MAX_REFERENCES = 2_000_000
const EMPTY = new Uint8Array(0)

const wrapRank: Record<Wrap, number> = { clamp: 0, mirror: 1, repeat: 2 }
const pairingRank: Record<Pairing, number> = {
  direct: 0,
  model: 1,
  animation: 2,
  particle: 3,
  'only-palette': 4,
  name: 5,
  recolour: 6,
}

function mergeWrap(a: Wrap, b: Wrap): Wrap {
  return wrapRank[b] > wrapRank[a] ? b : a
}

function bestPairing(a: Pairing, b: Pairing): Pairing {
  return pairingRank[b] < pairingRank[a] ? b : a
}

function c5(x: number): number {
  return (x << 3) | (x >>> 2)
}

function sampler(flags: number, offset: number): [Wrap, Wrap] {
  const axis = (i: number): Wrap => {
    if (!((flags >>> (offset + i)) & 1)) return 'clamp'
    return (flags >>> (offset + i + 2)) & 1 ? 'mirror' : 'repeat'
  }
  return [axis(0), axis(1)]
}

export function decodeTexture(
  format: number,
  width: number,
  height: number,
  color0Transparent: boolean | number,
  texels: Uint8Array,
  palette: Uint8Array = EMPTY,
  texels4x4: Uint8Array = texels,
  indices4x4: Uint8Array = EMPTY,
): Uint8Array {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width > 1024 ||
    height > 1024
  ) {
    throw new RomError('Invalid texture dimensions.')
  }

  const n = width * height
  const out = new Uint8Array(n * 4)
  const c0 = Boolean(color0Transparent)

  const palColor = (index: number): number => {
    const off = index * 2
    return off + 2 <= palette.length ? (palette[off] | (palette[off + 1] << 8)) & 0x7fff : 0
  }

  const writeRgb = (p: number, color: number, alpha: number) => {
    out[p] = c5(color & 31)
    out[p + 1] = c5((color >>> 5) & 31)
    out[p + 2] = c5((color >>> 10) & 31)
    out[p + 3] = alpha
  }

  if (format === 1) {
    if (texels.length < n) throw new RomError('A3I5 texture data is truncated.')
    for (let i = 0; i < n; i++) {
      const s = texels[i]
      const a = s >>> 5
      writeRgb(i * 4, palColor(s & 31), (a << 5) | (a << 2) | (a >>> 1))
    }
  } else if (format === 6) {
    if (texels.length < n) throw new RomError('A5I3 texture data is truncated.')
    for (let i = 0; i < n; i++) {
      const s = texels[i]
      writeRgb(i * 4, palColor(s & 7), c5(s >>> 3))
    }
  } else if (format === 2 || format === 3 || format === 4) {
    const bits = format === 2 ? 2 : format === 3 ? 4 : 8
    const per = 8 / bits
    const mask = (1 << bits) - 1
    const need = Math.ceil(n / per)
    if (texels.length < need) throw new RomError('Paletted texture data is truncated.')
    for (let i = 0; i < n; i++) {
      const s = (texels[Math.floor(i / per)] >>> ((i % per) * bits)) & mask
      if (c0 && s === 0) continue
      writeRgb(i * 4, palColor(s), 255)
    }
  } else if (format === 7) {
    if (texels.length < n * 2) throw new RomError('Direct texture data is truncated.')
    for (let i = 0; i < n; i++) {
      const color = texels[2 * i] | (texels[2 * i + 1] << 8)
      if (color & 0x8000) writeRgb(i * 4, color & 0x7fff, 255)
    }
  } else if (format === 5) {
    if (width % 4 !== 0 || height % 4 !== 0)
      throw new RomError('4x4 compressed texture dimensions must be multiples of 4.')
    const blocks = n / 16
    if (texels4x4.length < blocks * 4 || indices4x4.length < blocks * 2)
      throw new RomError('4x4 compressed texture data is truncated.')
    const t4View = new DataView(texels4x4.buffer, texels4x4.byteOffset, texels4x4.byteLength)
    const tiView = new DataView(indices4x4.buffer, indices4x4.byteOffset, indices4x4.byteLength)
    const blocksPerRow = width / 4
    // Mode 1 averages 8-bit channels directly; mode 3 re-quantizes through 5-bit, matching DeSmuME.
    const slot = new Uint8Array(16)
    const setSlot = (idx: number, color: number) => {
      const o = idx * 4
      slot[o] = c5(color & 31)
      slot[o + 1] = c5((color >>> 5) & 31)
      slot[o + 2] = c5((color >>> 10) & 31)
      slot[o + 3] = 255
    }

    for (let d = 0; d < blocks; d++) {
      const blk = t4View.getUint32(4 * d, true)
      const pi = tiView.getUint16(2 * d, true)
      const po = (pi & 0x3fff) * 2
      const mode = pi >>> 14

      slot.fill(0)
      setSlot(0, palColor(po))
      setSlot(1, palColor(po + 1))

      if (mode === 0) {
        setSlot(2, palColor(po + 2))
      } else if (mode === 1) {
        slot[8] = (slot[0] + slot[4]) >>> 1
        slot[9] = (slot[1] + slot[5]) >>> 1
        slot[10] = (slot[2] + slot[6]) >>> 1
        slot[11] = 255
      } else if (mode === 2) {
        setSlot(2, palColor(po + 2))
        setSlot(3, palColor(po + 3))
      } else {
        for (let ch = 0; ch < 3; ch++) {
          const a = slot[ch]
          const b = slot[4 + ch]
          slot[8 + ch] = c5((a * 5 + b * 3) >>> 6)
          slot[12 + ch] = c5((a * 3 + b * 5) >>> 6)
        }
        slot[11] = 255
        slot[15] = 255
      }

      const bx = (d % blocksPerRow) * 4
      const by = Math.floor(d / blocksPerRow) * 4
      for (let j = 0; j < 16; j++) {
        const s = ((blk >>> (j * 2)) & 3) * 4
        const p = ((by + (j >>> 2)) * width + bx + (j & 3)) * 4
        out[p] = slot[s]
        out[p + 1] = slot[s + 1]
        out[p + 2] = slot[s + 2]
        out[p + 3] = slot[s + 3]
      }
    }
  } else {
    throw new RomError(`Unsupported texture format: ${format}.`)
  }

  return out
}

function name16(r: Reader, at: number): string {
  return r.text(at, 16).split('\0')[0]
}

function section(r: Reader, type: string): Reader | undefined {
  if (r.size < 16) throw new RomError('Nitro 3D file header is truncated.')
  const count = r.u16(14)
  if (count > MAX_SECTIONS) throw new RomError('Nitro 3D file declares too many sections.')
  if (16 + 4 * count > r.size) throw new RomError('Nitro 3D section table is truncated.')
  for (let i = 0; i < count; i++) {
    const off = r.u32(16 + 4 * i)
    if (r.text(off, 4) !== type) continue
    const size = r.u32(off + 4)
    if (size < 8 || size > r.size - off) throw new RomError(`Section ${type} is truncated.`)
    return new Reader(r.slice(off, size))
  }
  return undefined
}

function readDict(r: Reader, at: number, spend: (n: number) => void): Array<[string, Reader]> {
  const count = r.u8(at + 1)
  spend(count)
  const infoOff = at + r.u16(at + 6)
  const stride = r.u16(infoOff)
  const stringsOff = infoOff + r.u16(infoOff + 2)
  const entries: Array<[string, Reader]> = []
  for (let i = 0; i < count; i++) {
    const start = infoOff + 4 + stride * i
    entries.push([name16(r, stringsOff + 16 * i), new Reader(r.slice(start, stride))])
  }
  return entries
}

function inner<K, L, V>(map: Map<K, Map<L, V>>, key: K): Map<L, V> {
  let found = map.get(key)
  if (!found) map.set(key, (found = new Map()))
  return found
}

type Tiling = { x: Wrap; y: Wrap }
/** Where something was found. `stem` is the file path without its extension. */
type Place = { stem: string; group: string }

const stemOf = (path: string) => path.replace(/\.[^./#]*$/, '')

function join(a: Tiling | undefined, b: Tiling | undefined): Tiling | undefined {
  return a && b ? { x: mergeWrap(a.x, b.x), y: mergeWrap(a.y, b.y) } : (a ?? b)
}

/**
 * Tiling per texture or material name. Names repeat between files, so the file with the same name counts first,
 * then the same group, then any file. Each keeps only its merged result, so a lookup never walks a list.
 */
class TilingTable {
  private byStem = new Map<string, Map<string, Tiling>>()
  private byGroup = new Map<string, Map<string, Tiling>>()
  private anywhere = new Map<string, Tiling>()

  add(name: string, { stem, group }: Place, tiling: Tiling) {
    const stems = inner(this.byStem, name)
    const groups = inner(this.byGroup, name)
    stems.set(stem, join(stems.get(stem), tiling)!)
    groups.set(group, join(groups.get(group), tiling)!)
    this.anywhere.set(name, join(this.anywhere.get(name), tiling)!)
  }

  inFile = (name: string, place: Place) => this.byStem.get(name)?.get(place.stem)
  inGroup = (name: string, place: Place, sharedGroup = place.group) =>
    join(this.byGroup.get(name)?.get(place.group), this.byGroup.get(name)?.get(sharedGroup))
  inAny = (name: string) => this.anywhere.get(name)
}

type Entry = {
  key: string
  name: string
  source: Pixels
  groups: Set<string>
  wrap: { x: Wrap; y: Wrap }
  pairing: Pairing
}

export async function extractTextures(
  files: RomFile[],
  groupOf: (path: string) => string,
  sharedGroup?: string,
  variants?: Variants,
): Promise<{ textures: RomTexture[]; skipped: Skipped[] }> {
  const pairs = new Map<string, Map<string, Pairing>>() // texture name -> palette name
  const textureTiling = new TilingTable()
  const materialTiling = new TilingTable()
  const animated = new Map<string, Map<string, Set<string>>>() // texture name -> group -> materials
  const skipped: Skipped[] = []
  const badContainers = new Set<number>()

  let references = 0
  function spend(n: number) {
    references += n
    if (references > MAX_REFERENCES)
      throw new RomLimitError('This ROM contains far more texture references than a real game.')
  }
  const dict = (r: Reader, at: number) => readDict(r, at, spend)

  function pair(texture: string, palette: string, pairing: Pairing) {
    const found = inner(pairs, texture)
    const known = found.get(palette)
    found.set(palette, known ? bestPairing(known, pairing) : pairing)
  }

  function skip(path: string, err: unknown, texture?: string) {
    if (!(err instanceof RomError) || err instanceof RomLimitError) throw err
    skipped.push({ path, reason: texture === undefined ? err.message : `${texture}: ${err.message}` })
  }

  for (let fi = 0; fi < files.length; fi++) {
    const file = files[fi]
    if (file.bytes.length < 4) continue
    const r = new Reader(file.bytes)
    const magic = r.text(0, 4)
    if (magic !== 'BMD0' && magic !== 'BTP0') continue

    const place = { stem: stemOf(file.path), group: groupOf(file.path) }
    try {
      if (magic === 'BMD0') {
        if (r.size < 16 || 16 + 4 * r.u16(14) > r.size) {
          badContainers.add(fi)
          throw new RomError('BMD0 header is truncated.')
        }
        const model = section(r, 'MDL0')
        if (!model) continue
        for (const [, entry] of dict(model, 8)) {
          const mo = entry.u32(0)
          const mb = mo + model.u32(mo + 8)
          const mats = dict(model, mb + 4)
          const texByMat = new Map<number, string>()

          for (const [texName, data] of dict(model, mb + model.u16(mb))) {
            const listOff = mb + data.u16(0)
            const count = data.u8(2)
            spend(count)
            for (let j = 0; j < count; j++) {
              const matIndex = model.u8(listOff + j)
              if (matIndex >= mats.length) throw new RomError('Material index is out of range.')
              texByMat.set(matIndex, texName)
              const descriptor = mats[matIndex][1]
              const flags = model.u32(mb + descriptor.u32(0) + 0x14)
              const [x, y] = sampler(flags, 16)
              textureTiling.add(texName, place, { x, y })
              materialTiling.add(mats[matIndex][0], place, { x, y })
            }
          }

          for (const [palName, data] of dict(model, mb + model.u16(mb + 2))) {
            const listOff = mb + data.u16(0)
            const count = data.u8(2)
            spend(count)
            for (let j = 0; j < count; j++) {
              const texName = texByMat.get(model.u8(listOff + j))
              if (texName !== undefined) pair(texName, palName, 'model')
            }
          }
        }
      } else {
        const pat = section(r, 'PAT0')
        if (!pat) continue
        for (const [, entry] of dict(pat, 8)) {
          const base = entry.u32(0)
          const texNamesOff = base + pat.u16(base + 8)
          const palNamesOff = base + pat.u16(base + 10)
          for (const [material, data] of dict(pat, base + 12)) {
            const frameCount = data.u16(0)
            spend(frameCount)
            const framesOff = base + data.u16(6)
            for (let j = 0; j < frameCount; j++) {
              const frame = framesOff + 4 * j
              const texName = name16(pat, texNamesOff + 16 * pat.u8(frame + 2))
              const groups = inner(animated, texName)
              const materials = groups.get(place.group)
              if (materials) materials.add(material)
              else groups.set(place.group, new Set([material]))
              const palIdx = pat.u8(frame + 3)
              if (palIdx !== 255) pair(texName, name16(pat, palNamesOff + 16 * palIdx), 'animation')
            }
          }
        }
      }
    } catch (err) {
      skip(file.path, err)
    }
  }

  function findTiling(texture: string, place: Place): Tiling {
    // Later frames of an animated texture appear in no model. They tile like the material the animation changes.
    const groups = animated.get(texture)
    const near = [groups?.get(place.group), sharedGroup === place.group ? undefined : groups?.get(sharedGroup ?? '')]
    const materials = near.some(Boolean) ? near : [...(groups?.values() ?? [])]
    for (const level of ['inFile', 'inGroup', 'inAny'] as const) {
      let found = textureTiling[level](texture, place, sharedGroup)
      for (const set of materials) {
        spend(set?.size ?? 0)
        for (const material of set ?? []) found = join(found, materialTiling[level](material, place, sharedGroup))
      }
      if (found) return found
    }
    return { x: 'clamp', y: 'clamp' }
  }

  const byKey = new Map<string, Entry>()

  let pixels = 0
  /** Counts every decode, also repeated ones. Small textures count as 1,024 pixels because hashing has a fixed cost. */
  function decode(...args: Parameters<typeof decodeTexture>): Uint8Array {
    pixels += Math.max(1024, args[1] * args[2])
    if (pixels > MAX_PIXELS) throw new RomLimitError('This ROM contains far more texture data than a real game.')
    return decodeTexture(...args)
  }

  async function register(
    name: string,
    width: number,
    height: number,
    data: Uint8Array,
    group: string,
    wrap: { x: Wrap; y: Wrap },
    pairing: Pairing,
  ) {
    const source: Pixels = { width, height, data }
    const key = await makeKey(source)
    const existing = byKey.get(key)
    if (existing) {
      existing.groups.add(group)
      existing.wrap.x = mergeWrap(existing.wrap.x, wrap.x)
      existing.wrap.y = mergeWrap(existing.wrap.y, wrap.y)
      if (pairingRank[pairing] < pairingRank[existing.pairing]) {
        existing.pairing = pairing
        existing.name = name
      }
      return
    }
    if (byKey.size >= MAX_TEXTURES)
      throw new RomLimitError(`ROM exceeds the limit of ${MAX_TEXTURES} textures.`)
    byKey.set(key, {
      key,
      name,
      source,
      groups: new Set([group]),
      wrap: { x: wrap.x, y: wrap.y },
      pairing,
    })
  }

  for (let fi = 0; fi < files.length; fi++) {
    if (badContainers.has(fi)) continue
    const file = files[fi]
    if (file.bytes.length < 4) continue
    const r = new Reader(file.bytes)
    const magic = r.text(0, 4)
    if (magic !== ' APS' && magic !== 'BMD0' && magic !== 'BTX0') continue

    const group = groupOf(file.path)
    const place = { stem: stemOf(file.path), group }
    try {
      if (magic === ' APS') {
        if (r.size < 28) throw new RomError('SPA particle archive header is truncated.')
        const texCount = r.u16(10)
        spend(texCount)
        const blocks: Array<{ pos: number; size: number }> = []
        let pos = r.u32(24)
        for (let i = 0; i < texCount; i++) {
          if (r.text(pos, 4) !== ' TPS') throw new RomError('Invalid particle texture block.')
          const blockSize = r.u32(pos + 28)
          if (blockSize < 32 || blockSize > r.size - pos)
            throw new RomError('Particle texture block is truncated.')
          blocks.push({ pos, size: blockSize })
          pos += blockSize
        }

        for (let i = 0; i < blocks.length; i++) {
          const texName = `particle_${i}`
          try {
            const p = blocks[i].pos
            const flags = r.u32(p + 4)
            const format = flags & 15
            const wShift = (flags >>> 4) & 15
            const hShift = (flags >>> 8) & 15
            if (wShift > 7 || hShift > 7)
              throw new RomError('Particle texture dimensions are out of range.')
            const width = 8 << wShift
            const height = 8 << hShift
            const c0 = (flags >>> 16) & 1
            // Bit 17 shares texels from another TPS entry while keeping this entry's own palette.
            const sharedIdx = (flags >>> 17) & 1 ? (flags >>> 18) & 255 : i
            const originBlock = blocks[sharedIdx]
            if (!originBlock) throw new RomError('Shared particle texture index is out of range.')
            const origin = originBlock.pos
            const tex = r.slice(origin + 32, r.u32(origin + 8))
            const pal = format === 7 ? EMPTY : r.slice(p + r.u32(p + 12), r.u32(p + 16))
            const data = decode(format, width, height, c0, tex, pal)
            const [x, y] = sampler(flags, 12)
            await register(texName, width, height, data, group, { x, y }, 'particle')
          } catch (err) {
            skip(file.path, err, texName)
          }
        }
        continue
      }

      const texSec = section(r, 'TEX0')
      if (!texSec) continue
      if (texSec.size < 60) throw new RomError('TEX0 header is truncated.')

      const texBase = texSec.u32(20)
      const tex4x4Base = texSec.u32(36)
      const idx4x4Base = texSec.u32(40)
      const palBase = texSec.u32(56)
      const palettes = new Map<string, number>()
      for (const [palName, entry] of dict(texSec, texSec.u32(52))) {
        palettes.set(palName, palBase + 8 * entry.u16(0))
      }

      for (const [texName, entry] of dict(texSec, texSec.u16(14))) {
        try {
          const flags = entry.u32(0)
          const width = 8 << ((flags >>> 20) & 7)
          const height = 8 << ((flags >>> 23) & 7)
          const format = (flags >>> 26) & 7
          const c0 = (flags >>> 29) & 1
          const offset = (flags & 0xffff) * 8
          if (format < 1 || format > 7) throw new RomError(`Unsupported texture format: ${format}.`)
          const wrap = findTiling(texName, place)

          if (format === 7) {
            const texOff = texBase + offset
            const tex = texSec.slice(texOff, texSec.size - texOff)
            const data = decode(format, width, height, c0, tex)
            await register(texName, width, height, data, group, wrap, 'direct')
            continue
          }

          const candidates = new Map<string, Pairing>()
          const known = pairs.get(texName)
          if (known) {
            const smaller = known.size < palettes.size ? known : palettes
            spend(smaller.size)
            for (const palette of smaller.keys()) {
              const pairing = known.get(palette)
              if (pairing && palettes.has(palette)) candidates.set(palette, pairing)
            }
          }

          if (candidates.size === 0) {
            if (palettes.size === 1) {
              for (const onlyPal of palettes.keys()) candidates.set(onlyPal, 'only-palette')
            } else {
              for (const guess of [texName, `${texName}_pl`]) {
                if (palettes.has(guess)) candidates.set(guess, 'name')
              }
            }
          }

          if (candidates.size === 0) {
            skipped.push({ path: file.path, reason: `${texName}: no matching local palette.` })
            continue
          }

          for (const [palName, pairing] of candidates) {
            const palOff = palettes.get(palName)!
            // Only format 5 can reach past 256 colours.
            const pal = texSec.slice(palOff, Math.min(texSec.size - palOff, format === 5 ? Infinity : 512))
            if (format === 5) {
              const t4Off = tex4x4Base + offset
              const tiOff = idx4x4Base + offset / 2
              const t4 = texSec.slice(t4Off, texSec.size - t4Off)
              const ti = texSec.slice(tiOff, texSec.size - tiOff)
              const data = decode(format, width, height, c0, EMPTY, pal, t4, ti)
              await register(texName, width, height, data, group, wrap, pairing)
              continue
            }
            const texOff = texBase + offset
            const tex = texSec.slice(texOff, texSec.size - texOff)
            await register(texName, width, height, decode(format, width, height, c0, tex, pal), group, wrap, pairing)
            for (const v of variants?.(file.path, texName, pal) ?? []) {
              const data = decode(format, width, height, v.opaque ? 0 : c0, tex, v.palette)
              await register(texName, width, height, data, group, wrap, 'recolour')
            }
          }
        } catch (err) {
          skip(file.path, err, texName)
        }
      }
    } catch (err) {
      skip(file.path, err)
    }
  }

  const textures: RomTexture[] = Array.from(byKey.values(), entry => ({
    key: entry.key,
    name: entry.name,
    source: entry.source,
    groups: Array.from(entry.groups).sort(),
    wrap: entry.wrap,
    pairing: entry.pairing,
  })).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))

  return { textures, skipped }
}
