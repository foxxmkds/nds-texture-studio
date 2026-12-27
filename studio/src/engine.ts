import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { writePack, type Pack } from './pack.ts'
import type { Own, OwnFile } from './own.ts'
import { models } from './scale.ts'
import type { RomTexture } from './textures.ts'
import type { Dress, Game, Reply, Request, Scaled } from './worker.ts'
import StudioWorker from './worker.ts?worker&inline'

export type Choice = keyof typeof models
export type Assets = { runtime: Blob; models: Record<Choice, Blob> }
/** Three workers stay under 1.5 GB in every browser. Four do not. */
export const lanes = 3

/** Fetches everything the page will ever need. Afterwards it works offline. A failure ends all downloads. */
export async function loadAssets(report?: (bytes: number) => void, again = false): Promise<Assets> {
  let bytes = 0
  const stop = new AbortController()
  async function load(path: string, sha256?: string) {
    const response = await fetch(new URL(path, document.baseURI), { signal: stop.signal, cache: again ? 'reload' : 'default' })
    if (!response.ok || !response.body) throw Error(`${path} could not be loaded (${response.status}).`)
    const parts: Uint8Array<ArrayBuffer>[] = []
    const reader = response.body.getReader()
    for (let part; !(part = await reader.read()).done;) {
      parts.push(part.value)
      if (!stop.signal.aborted) report?.(bytes += part.value.length)
    }
    const file = new Blob(parts)
    // A login page or a cut-off file also arrives as a success.
    if (sha256 && await digest(file) !== sha256) throw Error(`${path} arrived damaged.`)
    return file
  }
  const model = ({ file, sha256 }: { file: string; sha256: string }) => load(`models/${file}`, sha256)
  try {
    const [runtime, quality, fast] = await Promise.all([load(wasmUrl), model(models.quality), model(models.fast)])
    return { runtime, models: { quality, fast } }
  } finally {
    stop.abort()
  }
}

async function digest(file: Blob) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))
  return Array.from(hash, x => x.toString(16).padStart(2, '0')).join('')
}

/**
 * Compiles the runtime for one model. All workers of that model share the result.
 * Chrome compiles the busy parts again when a second model runs on the same copy, which takes 500 MB for a moment.
 * It also recognises equal files, so each copy ends with its own name in an empty custom section.
 */
async function compile(runtime: Blob, choice: Choice): Promise<WebAssembly.Module> {
  const name = new TextEncoder().encode(choice)
  const section = new Uint8Array([0, name.length + 1, name.length, ...name])
  return WebAssembly.compile(await new Blob([runtime, section]).arrayBuffer())
}

/** The worker stopped or had no memory left. */
export class WorkerError extends Error {}
const isOutOfMemory = ({ name, message }: { name: string; message: string }) =>
  name === 'RangeError' || /bad_alloc|out of memory|could not allocate|allocation failed/i.test(message)

/** One request at a time. Aborting ends the worker, because a running model cannot be interrupted. */
function ask<T>(worker: Worker, request: Request, signal?: AbortSignal, report?: (done: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const finish = (act: () => void) => {
      worker.onmessage = worker.onerror = worker.onmessageerror = null
      signal?.removeEventListener('abort', stop)
      act()
    }
    const crash = (message: string) => finish(() => { worker.terminate(); reject(new WorkerError(message)) })
    const stop = () => finish(() => { worker.terminate(); reject(signal!.reason) })
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      if ('done' in data) return report?.(data.done)
      finish(() => {
        if ('value' in data) resolve(data.value as T)
        else if (isOutOfMemory({ name: data.name, message: data.error })) reject(new WorkerError(data.error))
        else reject(Object.assign(Error(data.error), { name: data.name }))
      })
    }
    worker.onerror = event => { event.preventDefault(); crash(event.message || 'A worker stopped.') }
    worker.onmessageerror = () => crash('A worker sent an unreadable answer.')
    if (signal?.aborted) return stop()
    signal?.addEventListener('abort', stop, { once: true })
    worker.postMessage(request)
  })
}

/** Reads the ROM in its own worker, so its memory is freed afterwards. */
export const readGame = (file: Blob, signal?: AbortSignal) => once<Game>({ read: file }, signal)

/** Checks the visitor's own images and finds the textures they belong to. */
export const readOwn = (files: OwnFile[], textures: RomTexture[], report: (done: number) => void) =>
  once<Own>({ own: files, textures: textures.map(({ key, name }) => ({ key, name })) }, undefined, report)

async function once<T>(request: Request, signal?: AbortSignal, report?: (done: number) => void): Promise<T> {
  const worker = new StudioWorker()
  try {
    return await ask<T>(worker, request, signal, report)
  } finally {
    worker.terminate()
  }
}

type Task = {
  texture: RomTexture
  /** An upscaled texture that only gets a look. */
  dress?: Dress & { png: Uint8Array<ArrayBuffer> }
  signal?: AbortSignal
  resolve: (png: Uint8Array<ArrayBuffer>) => void
  reject: (reason: unknown) => void
}

/** Scales textures with one model. Workers start when they are needed and are kept. */
export class Scaler {
  readonly choice: Choice
  private readonly assets: Assets
  private compiled?: Promise<WebAssembly.Module>
  private readonly idle: Worker[] = []
  private readonly tasks: Task[] = []
  private readonly closing = new AbortController()
  private samples: { cost: number; ms: number }[] = []
  private busy = 0

  constructor(assets: Assets, choice: Choice) {
    this.assets = assets
    this.choice = choice
  }

  /** The compiled runtime. Rejects if the browser cannot use it. The next call then tries again. */
  runtime(): Promise<WebAssembly.Module> {
    return this.compiled ??= compile(this.assets.runtime, this.choice).catch(err => {
      this.compiled = undefined
      throw isOutOfMemory(err) ? new WorkerError(err.message) : err
    })
  }

  /** Work for the model: the pixels it sees, padding included. */
  cost({ source: { width, height } }: RomTexture): number {
    const border = 2 * models[this.choice].padding
    return (width + border) * (height + border)
  }

  /** Expected milliseconds for these textures, from the last ones scaled. Undefined before the first. */
  estimate(textures: RomTexture[]): number | undefined {
    if (!this.samples.length) return undefined
    const sum = (list: number[]) => list.reduce((a, b) => a + b, 0)
    const speed = sum(this.samples.map(s => s.ms)) / sum(this.samples.map(s => s.cost))
    return sum(textures.map(t => this.cost(t))) * speed / Math.min(lanes, textures.length || 1)
  }

  /** Returns the finished PNG. `first` goes ahead of everything that waits. */
  scale(texture: RomTexture, options: { signal?: AbortSignal; first?: boolean } = {}): Promise<Uint8Array<ArrayBuffer>> {
    return this.add({ texture, signal: options.signal }, options.first)
  }

  /** Gives an upscaled texture a look. It is quick, so an abort only counts before it starts. */
  dress(texture: RomTexture, png: Uint8Array<ArrayBuffer>, dress: Dress, options: { signal?: AbortSignal; first?: boolean } = {}): Promise<Uint8Array<ArrayBuffer>> {
    return this.add({ texture, dress: { ...dress, png }, signal: options.signal }, options.first)
  }

  private add(task: Omit<Task, 'resolve' | 'reject'>, first = false): Promise<Uint8Array<ArrayBuffer>> {
    return new Promise((resolve, reject) => {
      if (first) this.tasks.unshift({ ...task, resolve, reject })
      else this.tasks.push({ ...task, resolve, reject })
      this.next()
    })
  }

  private next() {
    while (this.busy < lanes && this.tasks.length) {
      const task = this.tasks.shift()!
      const stopped = [this.closing.signal, task.signal].find(s => s?.aborted)
      if (stopped) {
        task.reject(stopped.reason)
        continue
      }
      this.busy++
      this.run(task).then(task.resolve, task.reject).finally(() => {
        this.busy--
        this.next()
      })
    }
  }

  private async run({ texture, dress, signal: given }: Task) {
    const { assets, choice } = this
    const signal = dress ? undefined : given
    const both = signal ? AbortSignal.any([signal, this.closing.signal]) : this.closing.signal
    let worker = this.idle.pop()
    let usable = false
    try {
      if (!worker) {
        const runtime = await this.runtime()
        both.throwIfAborted()
        worker = new StudioWorker()
        await ask(worker, { open: { runtime, model: assets.models[choice], padding: models[choice].padding } }, both)
      }
      const { key, source, wrap } = texture
      if (dress) {
        const { png } = await ask<Scaled>(worker, { dress: { key, wrap, ...dress } }, both)
        usable = true
        return png
      }
      const { png, ms } = await ask<Scaled>(worker, { scale: { key, source, wrap } }, both)
      usable = true
      this.samples = [...this.samples, { cost: this.cost(texture), ms }].slice(-20)
      return png
    } finally {
      if (usable) this.idle.push(worker!)
      else worker?.terminate()
    }
  }

  /**
   * `own` images go into the pack as they are. `ready` finds textures that are upscaled already. `made` gets every
   * upscaled texture, still without its look, and `dress` says which look it gets.
   */
  async pack(
    textures: RomTexture[],
    options: {
      signal?: AbortSignal
      own?: ReadonlyMap<string, { png: Uint8Array<ArrayBuffer> }>
      ready?: (key: string) => Uint8Array<ArrayBuffer> | undefined
      made?: (texture: RomTexture, png: Uint8Array<ArrayBuffer>) => void
      dress?: (texture: RomTexture) => Dress | undefined
      report?: (done: number, total: number, left: number | undefined) => void
    } = {},
  ): Promise<Pack> {
    const own = new Map(options.own)
    // Largest first: the last few then finish close together.
    const items = [...textures].sort((a, b) => this.cost(b) - this.cost(a))
    // Held from the start: while the pack is made, new textures can push them out of the visitor's memory.
    const found = new Map<string, Uint8Array<ArrayBuffer>>()
    for (const { key } of items) {
      const png = own.has(key) ? undefined : options.ready?.(key)
      if (png) found.set(key, png)
    }
    const waiting = new Set(items.filter(t => !own.has(t.key) && !found.has(t.key)))
    return writePack(items, async (texture, signal) => {
      const mine = own.get(texture.key)
      if (mine) return mine.png
      const png = found.get(texture.key) ?? options.ready?.(texture.key) ?? await this.scale(texture, { signal })
      waiting.delete(texture)
      found.delete(texture.key)
      options.made?.(texture, png)
      const dress = options.dress?.(texture)
      return dress ? this.dress(texture, png, dress, { signal }) : png
    }, { lanes, signal: options.signal, report: (done, total) => options.report?.(done, total, this.estimate([...waiting])) })
  }

  close() {
    this.closing.abort(new DOMException('The model was changed.', 'AbortError'))
    for (const worker of this.idle.splice(0)) worker.terminate()
    for (const task of this.tasks.splice(0)) task.reject(this.closing.signal.reason)
  }
}
