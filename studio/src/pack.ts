import { decode, encode, hasPngSignature } from 'fast-png'
import { unzipSync, zipSync } from 'fflate'

export const scales = [2, 4, 8, 16, 32]
export const MiB = 1024 ** 2
export const residentBudget = 256 * MiB
const maxArchivePayload = 256 * MiB
const maxInput = 128 * MiB
const maxTextures = 4096
export type Pixels = { width: number; height: number; data: Uint8Array }
export type Texture = { key: string; label: string; source: Pixels; custom?: Pixels }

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

export function readPng(key: string, bytes: Uint8Array, original: boolean): Pixels {
  if (bytes.length > 64 * MiB || bytes.length < 33 || !hasPngSignature(bytes)) throw Error('Expected a PNG up to 64 MiB.')
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  checkSize(key, header.getUint32(16), header.getUint32(20), original)
  // Use raw channels so even RGB underneath zero alpha survives a round trip.
  const png = decode(bytes, { checkCrc: true })
  const { width, height, channels, depth } = png
  checkSize(key, width, height, original)
  if (depth !== 8 || channels < 3 || png.palette || png.transparency)
    throw Error('Save the image as an 8-bit RGB or RGBA PNG first.')
  const data = new Uint8Array(width * height * 4)
  if (channels === 4) data.set(png.data)
  else for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
    data[i] = png.data[j]; data[i + 1] = png.data[j + 1]; data[i + 2] = png.data[j + 2]; data[i + 3] = 255
  }
  return { width, height, data }
}

export function readZip(bytes: Uint8Array) {
  if (bytes.length > maxInput) throw Error('ZIP input exceeds 128 MiB.')
  const seen = new Set<string>()
  let total = 0
  return unzipSync(bytes, { filter(entry) {
    if (!/\.png$/i.test(entry.name) || /(^|\/)(__MACOSX|[.])/.test(entry.name)) return false
    const name = basename(entry.name)
    dimensions(name)
    if (seen.has(name)) throw Error(`Duplicate capture in ZIP: ${name}`)
    seen.add(name)
    total += entry.originalSize
    if (entry.originalSize > 64 * MiB || total > maxInput || seen.size > maxTextures)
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

export function writePack(items: Texture[], render: (item: Texture) => Pixels, report: (n: number) => void) {
  const entries: Record<string, Uint8Array> = {}
  let total = 0
  if (!items.length) throw Error('Select at least one texture.')
  for (const [i, item] of items.entries()) {
    if (entries[item.key]) throw Error('Duplicate texture key.')
    const png = render(item)
    checkSize(item.key, png.width, png.height, false)
    const bytes = encode({ ...png, channels: 4, depth: 8 })
    if (bytes.length > 64 * MiB) throw Error('An encoded PNG exceeds 64 MiB. Lower the scale.')
    total += bytes.length
    if (total > maxArchivePayload) throw Error('ZIP exceeds the browser export limit. Export smaller batches.')
    entries[item.key] = bytes
    report(i + 1)
  }
  return zipSync(entries, { level: 0 })
}
