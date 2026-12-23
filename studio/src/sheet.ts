import { drawPixels } from './stage.ts'
import type { RomTexture } from './textures.ts'

type Tile = { texture: RomTexture; label: HTMLLabelElement; input: HTMLInputElement; canvas: HTMLCanvasElement; text: HTMLElement; seen: boolean; turn: number }
type Options = {
  /** The finished picture of a texture, if there is one. */
  image: (key: string) => Uint8Array<ArrayBuffer> | undefined
  isOwn: (key: string) => boolean
  pick: (texture: RomTexture) => void
  /** Any click, also on the texture that is already shown. */
  again: (texture: RomTexture) => void
}

/** Two screen pixels for each pixel of the texture. Large ones get one. */
function zoom({ width, height }: { width: number; height: number }) {
  const long = Math.max(width, height)
  return long > 256 ? 256 / long : long > 128 ? 1 : 2
}

/** All textures of one course side by side, in their true proportions. Finished ones show their new version. */
export class Sheet {
  private readonly root: HTMLElement
  private readonly options: Options
  private tiles = new Map<string, Tile>()
  private observer: IntersectionObserver | null = null
  private waiting = new Set<string>()

  constructor(root: HTMLElement, options: Options) {
    this.root = root
    this.options = options
    // WebKit does not count a radio reached with the arrow keys as :focus-visible.
    root.addEventListener('keydown', () => root.classList.add('by-key'))
    root.addEventListener('pointerdown', () => root.classList.remove('by-key'))
  }

  show(textures: RomTexture[], current?: string) {
    this.observer?.disconnect()
    this.tiles = new Map()
    this.root.replaceChildren()
    this.root.scrollLeft = 0
    const byLabel = new Map<Element, Tile>()
    this.observer = new IntersectionObserver(entries => {
      for (const { isIntersecting, target } of entries) {
        const tile = byLabel.get(target)
        if (!isIntersecting || !tile) continue
        this.observer?.unobserve(target)
        tile.seen = true
        void this.draw(tile)
      }
    }, { rootMargin: '300px' })
    // Tall ones first, so the rows close up as on a printed sheet.
    const height = (t: RomTexture) => t.source.height * zoom(t.source)
    const width = (t: RomTexture) => t.source.width * zoom(t.source)
    for (const texture of [...textures].sort((a, b) => height(b) - height(a) || width(b) - width(a))) {
      const label = document.createElement('label')
      label.className = 'tile'
      label.dataset.key = texture.key
      const input = document.createElement('input')
      input.type = 'radio'
      input.name = 'preview-texture'
      input.className = 'tile-input'
      input.value = texture.key
      input.checked = texture.key === current
      input.addEventListener('change', () => { if (input.checked) this.options.pick(texture) })
      input.addEventListener('click', () => this.options.again(texture))
      const canvas = document.createElement('canvas')
      canvas.className = 'tile-canvas'
      canvas.setAttribute('aria-hidden', 'true')
      canvas.style.width = `${width(texture)}px`
      canvas.style.height = `${height(texture)}px`
      const text = document.createElement('span')
      text.className = 'sr-only'
      label.append(input, canvas, text)
      const tile = { texture, label, input, canvas, text, seen: false, turn: 0 }
      this.tiles.set(texture.key, tile)
      byLabel.set(label, tile)
      this.mark(tile)
      this.root.append(label)
      this.observer.observe(label)
    }
  }

  select(key: string) {
    const tile = this.tiles.get(key)
    if (!tile) return
    tile.input.checked = true
    tile.label.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  /** Draws one texture again. */
  refresh(key: string) {
    const tile = this.tiles.get(key)
    if (!tile) return
    this.mark(tile)
    if (tile.seen) void this.draw(tile)
  }

  /** Draws all textures again after the finished pictures have changed. The visitor's own ones stay as they are. */
  refreshScaled() {
    for (const { texture: { key } } of this.tiles.values()) if (!this.options.isOwn(key)) this.refresh(key)
  }

  /** Fades the textures of a running pack until they are done. */
  setWaiting(keys: ReadonlySet<string> | null) {
    this.waiting = new Set(keys)
    for (const tile of this.tiles.values()) this.mark(tile)
  }

  setDone(key: string) {
    this.waiting.delete(key)
    this.refresh(key)
  }

  private mark({ texture: { key, name, source }, label, text }: Tile) {
    const own = this.options.isOwn(key)
    label.classList.toggle('is-own', own)
    label.classList.toggle('is-waiting', this.waiting.has(key))
    text.textContent = `${name}, ${source.width} × ${source.height}${own ? ', your own image' : ''}`
  }

  private decoding = 0
  private readonly queue: (() => void)[] = []

  /** Three at a time: an own image can need 64 MB while it is decoded. */
  private async decode(png: Uint8Array<ArrayBuffer>, resizeWidth: number, resizeHeight: number, wanted: () => boolean) {
    if (this.decoding >= 3) await new Promise<void>(resolve => this.queue.push(resolve))
    else this.decoding++
    try {
      if (!wanted()) return undefined
      return await createImageBitmap(new Blob([png], { type: 'image/png' }), { resizeWidth, resizeHeight, resizeQuality: 'high' })
    } finally {
      const next = this.queue.shift()
      if (next) next()
      else this.decoding--
    }
  }

  private async draw(tile: Tile) {
    const { canvas, texture: { key, source } } = tile
    const turn = ++tile.turn
    const png = this.options.image(key)
    if (!png) {
      canvas.classList.remove('is-smooth')
      return drawPixels(canvas, source)
    }
    const scale = zoom(source) * Math.min(3, Math.max(1, devicePixelRatio))
    const width = Math.round(source.width * scale)
    const height = Math.round(source.height * scale)
    const bitmap = await this.decode(png, width, height, () => turn === tile.turn && this.tiles.get(key) === tile)
    if (!bitmap) return
    if (turn === tile.turn) {
      canvas.width = width
      canvas.height = height
      canvas.classList.add('is-smooth')
      const ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      }
    }
    bitmap.close()
  }
}
