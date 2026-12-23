import { decode, encode, hasPngSignature, type DecodedPng } from 'fast-png'
import { unzipSync, zipSync, zlibSync } from 'fflate'

export const scales = [2, 4, 8, 16, 32]
export const MiB = 1024 ** 2
export const residentBudget = 256 * MiB
const maxArchivePayload = 512 * MiB // All courses are about 240 MiB. Own images may add 256 MiB, see own.ts.
const maxPng = 64 * MiB
const maxInput = 128 * MiB
/** What the visitor's own images may take together. */
export const maxOwn = 256 * MiB
const maxTextures = 4096
export type Pixels = { width: number; height: number; data: Uint8Array }
export type Texture = { key: string; label: string; source: Pixels; custom?: Pixels }
export type Pack = { zip: Uint8Array; textures: number; packed: number; decoded: number }

export function dimensions(key: string) {
  const match = /^(8|16|32|64|128|256|512|1024)x(8|16|32|64|128|256|512|1024)-[a-f0-9]{64}\.png$/.exec(key)
  if (!match) throw Error(`${key} needs its original DeSmuME capture filename.`)
  return [Number(match[1]), Number(match[2])]
}

export async function makeKey({ width, height, data }: Pixels) {
  const bytes = await crypto.subtle.digest('SHA-256', new Uint8Array(data))
  const hex = Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('')
  return `${width}x${height}-${hex}.png`
}

function checkSize(key: string, width: number, height: number, original: boolean) {
  const [w, h] = dimensions(key)
  if (width > 4096 || height > 4096 || !(original ? [1] : scales).includes(width / w) || width / w !== height / h)
    throw Error(original ? `Expected a native ${w} × ${h} capture.` :
      `Use a uniform 2×, 4×, 8×, 16× or 32× replacement for ${w} × ${h}, up to 4096 px per side.`)
}

function pngHeader(key: string, bytes: Uint8Array, original: boolean, rgbaOnly: boolean) {
  if (!(bytes instanceof Uint8Array) || bytes.length > maxPng || bytes.length < 33 || !hasPngSignature(bytes))
    throw Error('Expected a PNG up to 64 MiB.')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452)
    throw Error('Expected a PNG up to 64 MiB.')
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  checkSize(key, width, height, original)
  const depth = bytes[24]
  const color = bytes[25]
  if (rgbaOnly && (depth !== 8 || color !== 6)) throw Error('Expected an 8-bit RGBA PNG.')
  if (depth < 8 && bytes[28]) throw Error('Save the image without interlacing first.') // fast-png reads these wrong.
  return { width, height }
}

export function readPng(key: string, bytes: Uint8Array, original: boolean): Pixels {
  pngHeader(key, bytes, original, false)
  // Use raw channels so even RGB underneath zero alpha survives a round trip.
  const png = decode(bytes, { checkCrc: true })
  const { width, height } = png
  checkSize(key, width, height, original)
  return { width, height, data: toRgba(png) }
}

/** Every kind of PNG as 8-bit RGBA: grey, palette, 1 to 16 bits, and one colour that counts as transparent. */
function toRgba({ width, height, data: from, depth, channels, palette, transparency }: DecodedPng) {
  const data = new Uint8Array(width * height * 4)
  if (depth === 8 && channels === 4) {
    data.set(from)
    return data
  }
  const row = Math.ceil(width * depth / 8) // Below 8 bits there is one channel, and several pixels share a byte.
  const most = 2 ** depth - 1
  const colours = channels > 2 ? 3 : 1
  const see = !palette && transparency?.length ? transparency : undefined
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) {
    const at = (y * width + x) * channels
    const first = depth < 8 ? from[y * row + (x * depth >> 3)] >> 8 - depth - (x * depth & 7) & most : from[at]
    if (palette) {
      const colour = palette[first]
      if (!colour) throw Error('It uses a colour that is not in its palette.')
      data[i] = colour[0]
      data[i + 1] = colour[1]
      data[i + 2] = colour[2]
      data[i + 3] = colour[3] ?? 255
      continue
    }
    data[i] = Math.round(first / most * 255)
    data[i + 1] = colours === 1 ? data[i] : Math.round(from[at + 1] / most * 255)
    data[i + 2] = colours === 1 ? data[i] : Math.round(from[at + 2] / most * 255)
    data[i + 3] = channels === colours ? 255 : Math.round(from[at + colours] / most * 255)
    if (see && first === see[0] && (colours === 1 || (from[at + 1] === see[1] && from[at + 2] === see[2]))) data[i + 3] = 0
  }
  return data
}

/** Like encodeTexture, but each row is stored as differences. Slower, and about half as large for painted pictures. */
function encodeSmall({ width, height, data }: Pixels): Uint8Array<ArrayBuffer> {
  const stride = width * 4
  const raw = new Uint8Array(height * (stride + 1))
  for (let y = 0; y < height; y++) {
    const from = y * stride, to = y * (stride + 1)
    let sub = 0, up = 0
    for (let i = 0; i < stride; i++) {
      const v = data[from + i]
      sub += Math.abs((v - (i < 4 ? 0 : data[from + i - 4])) << 24 >> 24)
      up += Math.abs((v - (y ? data[from + i - stride] : 0)) << 24 >> 24)
    }
    const filter = up < sub ? 2 : 1
    raw[to] = filter
    for (let i = 0; i < stride; i++) {
      const before = filter === 1 ? (i < 4 ? 0 : data[from + i - 4]) : y ? data[from + i - stride] : 0
      raw[to + 1 + i] = data[from + i] - before
    }
  }
  const head = new Uint8Array(13)
  const view = new DataView(head.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  head.set([8, 6], 8)
  const parts = [chunk('IHDR', head), chunk('IDAT', zlibSync(raw, { level: 4 })), chunk('IEND', new Uint8Array(0))]
  return join([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ...parts])
}

function chunk(type: string, data: Uint8Array) {
  const bytes = new Uint8Array(data.length + 12)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) bytes[4 + i] = type.charCodeAt(i)
  bytes.set(data, 8)
  let crc = -1
  for (let i = 4; i < data.length + 8; i++) {
    crc ^= bytes[i]
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  view.setUint32(data.length + 8, ~crc)
  return bytes
}

function join(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}

/** The picture of a checked 8-bit RGBA PNG and nothing else: no texts, no profiles, no hidden data. Others are written again. */
export function cleanPng(key: string, bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const pixels = readPng(key, bytes, false)
  if (bytes[25] !== 6 || bytes[28] !== 0) return encodeSmall(pixels)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const parts = [bytes.subarray(0, 8)]
  for (let at = 8; at + 12 <= bytes.length;) {
    const end = at + 12 + view.getUint32(at)
    const type = view.getUint32(at + 4)
    if (type === 0x49484452 || type === 0x49444154 || type === 0x49454e44) parts.push(bytes.subarray(at, end)) // IHDR, IDAT, IEND
    if (type === 0x49454e44) break
    at = end
  }
  return join(parts)
}

export function encodeTexture(key: string, pixels: Pixels, original = false): Uint8Array {
  checkSize(key, pixels.width, pixels.height, original)
  if (pixels.data.length !== pixels.width * pixels.height * 4)
    throw Error('Expected RGBA8 pixel data matching width and height.')
  const bytes = encode({ width: pixels.width, height: pixels.height, data: pixels.data, channels: 4, depth: 8 })
  if (bytes.length > maxPng) throw Error('An encoded PNG exceeds 64 MiB. Lower the scale.')
  return bytes.slice() // The encoder's own buffer is about twice as large.
}

/** The PNG files of a ZIP one after another, whatever their names are. Damaged ones come as undefined. Only a part of the ZIP is unpacked at any time. */
export function* eachPng(bytes: Uint8Array): Generator<[path: string, png: Uint8Array | undefined]> {
  const parts: Set<string>[] = []
  let size = Infinity, total = 0, count = 0
  unzipSync(bytes, { filter({ name, originalSize }) {
    if (!isPng(name)) return false
    originalSize = Math.min(originalSize, maxPng) // A larger one is refused later, by itself.
    if ((total += originalSize) > maxOwn || ++count > maxTextures)
      throw Error('It holds more than 256 MB or 4096 images.')
    if (size + originalSize > 16 * MiB) {
      parts.push(new Set())
      size = 0
    }
    size += originalSize
    parts.at(-1)!.add(name)
    return false
  } })
  for (const part of parts) {
    let files
    try {
      files = unzipSync(bytes, { filter: ({ name }) => part.has(name) })
    } catch {
      for (const path of part) {
        let png
        try {
          png = unzipSync(bytes, { filter: ({ name }) => name === path })[path]
        } catch {}
        yield [path, png]
      }
      continue
    }
    yield* Object.entries(files)
  }
}

const isPng = (path: string) => /\.png$/i.test(path) && !/(^|\/)(__MACOSX|[.])/.test(path)

export function readZip(bytes: Uint8Array) {
  if (bytes.length > maxInput) throw Error('ZIP input exceeds 128 MiB.')
  const seen = new Set<string>()
  let total = 0
  return unzipSync(bytes, { filter(entry) {
    if (!isPng(entry.name)) return false
    const name = basename(entry.name)
    dimensions(name)
    if (seen.has(name)) throw Error(`Duplicate capture in ZIP: ${name}`)
    seen.add(name)
    total += entry.originalSize
    if (entry.originalSize > maxPng || total > maxInput || seen.size > maxTextures)
      throw Error('ZIP exceeds the 128 MiB unpacked or 4096 texture limit.')
    return true
  } })
}

const basename = (path: string) => path.split(/[/\\]/).pop()!

export async function importFiles(files: File[]): Promise<Texture[]> {
  const result: Texture[] = []
  const seen = new Set<string>()
  let memory = 0, total = 0
  async function add(path: string, bytes: Uint8Array) {
    const key = basename(path)
    if (seen.has(key)) throw Error(`Duplicate capture: ${key}`)
    const [w, h] = dimensions(key)
    memory += w * h * 4
    if (memory > maxInput || result.length >= maxTextures) throw Error('Split captures into batches of up to 128 MiB and 4096 textures.')
    const source = readPng(key, bytes, true)
    if (await makeKey(source) !== key) throw Error(`${key} does not match the captured pixels. Import untouched originals and use Replace PNG for edits.`)
    seen.add(key)
    result.push({ key, source, label: key.split('-')[1].slice(0, 12) })
  }
  for (const file of files) {
    if (file.name.startsWith('.')) continue
    if (!/\.(zip|png)$/i.test(file.name)) {
      if (files.length === 1) throw Error('Choose a capture folder, its ZIP or original PNGs.')
      continue
    }
    total += file.size
    if (total > maxInput) throw Error('Split archives or PNGs into batches of up to 128 MiB.')
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (/\.zip$/i.test(file.name)) {
      for (const [path, data] of Object.entries(readZip(bytes))) await add(path, data)
    } else await add(file.name, bytes)
  }
  if (!result.length) throw Error('No captures found. Choose original, named DeSmuME PNGs.')
  return result.sort((a, b) => a.key.localeCompare(b.key))
}

export async function writePack<T extends { key: string }>(
  items: T[],
  make: (item: T, signal?: AbortSignal) => Uint8Array | Promise<Uint8Array>,
  options?: { lanes?: number; signal?: AbortSignal; report?: (done: number, total: number) => void },
): Promise<Pack> {
  items = items.slice() // The caller's list may change while this runs.
  if (!items.length) throw Error('Select at least one texture.')
  const seen = new Set<string>()
  for (const item of items) {
    dimensions(item.key)
    if (seen.has(item.key)) throw Error(`Duplicate texture key: ${item.key}`)
    seen.add(item.key)
  }
  const lanes = options?.lanes ?? 1
  if (!Number.isInteger(lanes) || lanes < 1) throw Error('Lanes must be a positive integer.')
  const signal = options?.signal
  if (signal?.aborted) throw signal.reason

  return await new Promise<Pack>((resolve, reject) => {
    const results = new Array<Uint8Array>(items.length)
    const stop = new AbortController()
    let next = 0
    let done = 0
    let packed = 0
    let decoded = 0
    let settled = false

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort)
    }

    const fail = (err: unknown) => {
      if (settled) return
      settled = true
      cleanup()
      if (!stop.signal.aborted) stop.abort(err)
      reject(err)
    }

    const onAbort = () => {
      fail(signal!.reason)
    }

    if (signal) signal.addEventListener('abort', onAbort, { once: true })

    const lane = async () => {
      while (!settled && next < items.length) {
        const i = next++
        const item = items[i]
        let bytes: Uint8Array
        try {
          bytes = await make(item, stop.signal)
        } catch (err) {
          fail(err)
          return
        }
        if (settled) return
        try {
          const { width, height } = pngHeader(item.key, bytes, false, true)
          packed += bytes.length
          if (packed > maxArchivePayload) throw Error('ZIP exceeds the browser export limit. Export smaller batches.')
          decoded += width * height * 4
          results[i] = bytes
          done++
          options?.report?.(done, items.length)
        } catch (err) {
          fail(err)
          return
        }
        if (done === items.length) {
          if (settled) return
          settled = true
          cleanup()
          try {
            const entries: Record<string, Uint8Array> = {}
            for (let k = 0; k < items.length; k++) entries[items[k].key] = results[k]
            resolve({ zip: zipSync(entries, { level: 0 }), textures: items.length, packed, decoded })
          } catch (err) {
            reject(err)
          }
          return
        }
      }
    }

    const count = Math.min(lanes, items.length)
    for (let l = 0; l < count; l++) void lane()
  })
}
