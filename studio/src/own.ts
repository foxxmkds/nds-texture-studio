import { cleanPng, dimensions, eachPng, maxOwn, MiB, scales } from './pack.ts'

/** A file from the visitor. `key` is the texture it was dropped on. With `chosen` it was picked for that texture in a dialog. */
export type OwnFile = { name: string; file: Blob; key?: string; chosen?: boolean }
export type OwnTexture = { key: string; png: Uint8Array<ArrayBuffer>; width: number; height: number }
export type Own = { added: OwnTexture[]; unknown: string[]; failed: { name: string; reason: string }[] }

const maxFiles = 4096
const base = (path: string) => path.split(/[/\\]/).pop()!
/** The names this page gives to files are 70 characters long. */
const short = (path: string) => base(path).replace(/([a-f0-9]{8})[a-f0-9]{56}/i, '$1…')
const reasonOf = (err: unknown) => (err instanceof Error && err.message ? err.message : String(err))

/**
 * Finds the texture for a file. `sure` means the file name holds the name the emulator uses, which is the texture's
 * own fingerprint. Otherwise the game's own name counts, if only one texture has it.
 */
export function finder(textures: { key: string; name: string }[]) {
  const keys = new Set(textures.map(t => t.key))
  const byName = new Map<string, string | null>()
  for (const { key, name } of textures) {
    const low = name.toLowerCase()
    byName.set(low, byName.has(low) ? null : key)
  }
  return (path: string): { key?: string; sure?: boolean; shared?: boolean } => {
    const name = base(path)
    const print = /\d+x\d+-[a-f0-9]{64}/i.exec(name)
    if (print) {
      const key = `${print[0].toLowerCase()}.png`
      return keys.has(key) ? { key, sure: true } : {}
    }
    const key = byName.get(name.replace(/\.png$/i, '').toLowerCase())
    return key ? { key } : { shared: key === null }
  }
}

/** Says which sizes would do, if the size is what is wrong. */
function wrongSize(key: string, png: Uint8Array): string | undefined {
  if (png.length < 24 || png[0] !== 0x89 || png[1] !== 0x50) return 'It is not a PNG image.'
  const view = new DataView(png.buffer, png.byteOffset)
  const [w, h] = dimensions(key)
  const width = view.getUint32(16), height = view.getUint32(20)
  const fits = scales.filter(s => w * s <= 4096 && h * s <= 4096)
  if (fits.some(s => width === w * s && height === h * s)) return undefined
  const example = fits.includes(4) ? 4 : 2
  return `It is ${width} × ${height}. It must be ${fits.join(', ').replace(/, ([^,]*)$/, ' or $1')} times ${w} × ${h}, for example ${w * example} × ${h * example}.`
}

/** Reads PNG files and packs. Each image must be 2, 4, 8, 16 or 32 times as large as its original. */
/** `report` gets the number of images read so far. */
export async function readOwn(files: OwnFile[], textures: { key: string; name: string }[], report?: (done: number) => void): Promise<Own> {
  if (files.length > maxFiles || files.reduce((sum, f) => sum + f.file.size, 0) > maxOwn)
    throw Error(`These are more than ${maxOwn / MiB} MB or ${maxFiles} files. Add a part of them.`)
  const find = finder(textures)
  const added = new Map<string, OwnTexture>()
  const unknown: string[] = []
  const failed: Own['failed'] = []
  const add = (path: string, bytes: Uint8Array, target?: string, chosen = false) => {
    const found = find(path)
    // A fingerprint cannot be wrong. The place of a drop can.
    const key = found.sure && !chosen ? found.key : target ?? found.key
    if (!key) {
      if (found.shared) failed.push({ name: short(path), reason: 'Several textures have this name. Drop it on the right one.' })
      else unknown.push(short(path))
      return
    }
    try {
      if (added.has(key)) throw Error('Another image in this drop is for the same texture.')
      const size = wrongSize(key, bytes)
      if (size) throw Error(size)
      const png = cleanPng(key, bytes)
      const view = new DataView(png.buffer)
      added.set(key, { key, png, width: view.getUint32(16), height: view.getUint32(20) })
      report?.(added.size)
    } catch (err) {
      failed.push({ name: short(path), reason: reasonOf(err) })
    }
  }
  for (const { name, file, key, chosen } of files) {
    let bytes
    try {
      bytes = new Uint8Array(await file.arrayBuffer())
    } catch {
      failed.push({ name: short(name), reason: 'The browser may not read this file.' })
      continue
    }
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
      add(name, bytes, key, chosen)
      continue
    }
    try {
      for (const [path, png] of eachPng(bytes)) {
        if (png) add(path, png)
        else failed.push({ name: short(path), reason: 'It is damaged in the ZIP.' })
      }
    } catch (err) {
      console.warn(err)
      failed.push({ name: short(name), reason: err instanceof Error && err.message.startsWith('It ') ? err.message : 'It is not a ZIP file that can be read.' })
    }
  }
  return { added: [...added.values()], unknown, failed }
}
