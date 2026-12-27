import * as ort from 'onnxruntime-web/wasm'
import { applyLook, type Look } from './look.ts'
import { readOwn, type Own, type OwnFile } from './own.ts'
import { encodeTexture, readPng } from './pack.ts'
import { gameVariants, groupOf, isMkds, sharedGroup } from './mkds.ts'
import { readRom, type Skipped } from './rom.ts'
import { upscale, type Run } from './scale.ts'
import { extractTextures, type RomTexture } from './textures.ts'

export type Game = { code: string; title: string; mkds: boolean; textures: RomTexture[]; skipped: Skipped[] }
/** A look for one texture. `plants` says whether Sunny may recolour grass and leaves in it. */
export type Dress = { look: Look; plants: boolean }
export type Request =
  | { read: Blob }
  | { own: OwnFile[]; textures: { key: string; name: string }[] }
  | { open: { runtime: WebAssembly.Module; model: Blob; padding: number } }
  | { scale: Pick<RomTexture, 'key' | 'source' | 'wrap'> }
  | { dress: Pick<RomTexture, 'key' | 'wrap'> & Dress & { png: Uint8Array<ArrayBuffer> } }
export type Scaled = { png: Uint8Array<ArrayBuffer>; ms: number }
export type Reply = { done: number } | { value: Game | Scaled | Own | null } | { error: string; name: string }

let model: { padding: number; run: Run } | undefined
const used: Float32Array[] = []

/** Returns the memory now. Waiting for the garbage collector adds over 100 MB in Firefox. */
const free = ({ buffer }: { buffer: ArrayBufferLike }) => { (buffer as ArrayBuffer & { transfer?: (size: number) => void }).transfer?.(0) }

async function open({ runtime, model: file, padding }: { runtime: WebAssembly.Module; model: Blob; padding: number }) {
  // The page compiled the runtime once. Compiling it again in each worker would cost time and over 100 MB each.
  const { instantiate } = WebAssembly
  WebAssembly.instantiate = (async (_: unknown, imports: WebAssembly.Imports) =>
    ({ module: runtime, instance: await instantiate(runtime, imports) })) as unknown as typeof instantiate
  ort.env.wasm.numThreads = 1
  ort.env.wasm.proxy = false
  ort.env.wasm.wasmBinary = new ArrayBuffer(8) // Never read, but without it the runtime is fetched.
  const session = await ort.InferenceSession.create(await file.arrayBuffer(), { executionProviders: ['wasm'] })
  const run: Run = async (pixels, width, height) => {
    const input = new ort.Tensor('float32', pixels, [1, 3, height, width])
    const { result } = await session.run({ pixels: input })
    const data = result.data as Float32Array
    result.dispose()
    input.dispose()
    used.push(pixels, data)
    return data
  }
  model = { padding, run }
}

async function read(file: Blob): Promise<Game> {
  const rom = readRom(new Uint8Array(await file.arrayBuffer()))
  const mkds = isMkds(rom.code)
  const { textures, skipped } = mkds
    ? await extractTextures(rom.files, groupOf, sharedGroup, gameVariants(rom))
    : await extractTextures(rom.files, () => 'All textures')
  return { code: rom.code, title: rom.title, mkds, textures, skipped: [...rom.skipped, ...skipped] }
}

async function answer(request: Request): Promise<{ value: Game | Scaled | Own | null; move: Transferable[] }> {
  if ('read' in request) {
    const value = await read(request.read)
    return { value, move: value.textures.map(t => t.source.data.buffer as ArrayBuffer) }
  }
  if ('own' in request) {
    const value = await readOwn(request.own, request.textures, done => self.postMessage({ done } satisfies Reply))
    return { value, move: value.added.map(t => t.png.buffer) }
  }
  if ('open' in request) {
    await open(request.open)
    return { value: null, move: [] }
  }
  if ('dress' in request) {
    const start = performance.now()
    const { key, wrap, png: plain, look, plants } = request.dress
    const png = new Uint8Array(encodeTexture(key, applyLook(readPng(key, plain, false), look, { wrap, plants })))
    return { value: { png, ms: performance.now() - start }, move: [png.buffer] }
  }
  if (!model) throw Error('The model is not loaded.')
  const start = performance.now()
  const pixels = await upscale(request.scale, model.padding, model.run)
  for (const buffer of used.splice(0)) free(buffer)
  const png = new Uint8Array(encodeTexture(request.scale.key, pixels))
  free(pixels.data)
  return { value: { png, ms: performance.now() - start }, move: [png.buffer] }
}

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    const { value, move } = await answer(data)
    self.postMessage({ value } satisfies Reply, { transfer: move })
  } catch (err) {
    const { message, name } = err instanceof Error ? err : Error(String(err))
    self.postMessage({ error: message, name } satisfies Reply)
  }
}
