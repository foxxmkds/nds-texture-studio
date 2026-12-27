import type { Pixels } from './pack.ts'
import type { RomTexture } from './textures.ts'

export type StageStatus = 'waiting' | 'scaling' | 'failed'

/** For display only. A canvas changes colours under transparent pixels, so keys and packs never read from it. */
export function drawPixels(canvas: HTMLCanvasElement, source: Pixels) {
  canvas.width = source.width
  canvas.height = source.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const img = ctx.createImageData(source.width, source.height)
  img.data.set(source.data)
  ctx.putImageData(img, 0, 0)
}

export class Stage {
  private readonly viewport: HTMLElement
  private readonly canvas: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D
  private readonly kerb: HTMLElement
  private readonly rightTag: HTMLElement
  private readonly slider: HTMLInputElement
  private readonly cropNote: HTMLElement
  private readonly observer: ResizeObserver
  private origCanvas: HTMLCanvasElement | null = null
  private origWidth = 0
  private origHeight = 0
  private upscaled: ImageBitmap | null = null
  private split = 0.5
  private moving = 0
  private cover = false
  private decodeSeq = 0
  private dragging = false
  private pointerId = -1
  private touchStart: { x: number; y: number } | null = null
  private cssW = 0
  private cssH = 0
  private colours = { behind: '#000000', checker: '#000000', edge: '#000000' }

  constructor(root: HTMLElement) {
    const viewport = root.querySelector<HTMLElement>('.stage-viewport')
    const canvas = root.querySelector<HTMLCanvasElement>('.stage-canvas')
    const kerb = root.querySelector<HTMLElement>('.kerb')
    const rightTag = root.querySelector<HTMLElement>('.stage-tag-right')
    const slider = root.querySelector<HTMLInputElement>('#stage-slider')
    const cropNote = root.querySelector<HTMLElement>('.caption-crop')
    const ctx = canvas?.getContext('2d')
    if (!viewport || !canvas || !ctx || !kerb || !rightTag || !slider || !cropNote) {
      throw Error('Stage elements are missing.')
    }
    this.viewport = viewport
    this.canvas = canvas
    this.ctx = ctx
    this.kerb = kerb
    this.rightTag = rightTag
    this.slider = slider
    this.cropNote = cropNote

    this.kerb.style.left = '50%'
    this.slider.addEventListener('input', () => {
      this.stopMoving()
      this.setSplit(Number(this.slider.value) / 100)
    })

    this.viewport.addEventListener('pointerdown', e => {
      if (!e.isPrimary) return endDrag() // Two fingers zoom the page.
      if (e.pointerType === 'mouse' && e.button !== 0) return
      this.stopMoving()
      this.dragging = true
      this.pointerId = e.pointerId
      this.viewport.setPointerCapture(e.pointerId)
      this.viewport.classList.add('is-dragging')
      // A finger may be about to scroll the page. The divider waits until it moves sideways or taps.
      if (e.pointerType === 'touch') this.touchStart = { x: e.clientX, y: e.clientY }
      else this.moveToClientX(e.clientX)
    })
    this.viewport.addEventListener('pointermove', e => {
      if (!this.dragging || e.pointerId !== this.pointerId) return
      if (this.touchStart) {
        const sideways = Math.abs(e.clientX - this.touchStart.x)
        if (sideways < 5 || sideways <= Math.abs(e.clientY - this.touchStart.y)) return
        this.touchStart = null
      }
      this.moveToClientX(e.clientX)
    })
    const endDrag = (e?: PointerEvent) => {
      if (!this.dragging || (e && e.pointerId !== this.pointerId)) return
      if (this.touchStart && e?.type === 'pointerup') this.moveToClientX(e.clientX)
      const id = this.pointerId
      this.touchStart = null
      this.dragging = false
      this.pointerId = -1
      this.viewport.classList.remove('is-dragging')
      if (this.viewport.hasPointerCapture(id)) this.viewport.releasePointerCapture(id)
    }
    this.viewport.addEventListener('pointerup', endDrag)
    this.viewport.addEventListener('pointercancel', endDrag)

    this.observer = new ResizeObserver(() => {
      this.cssW = this.viewport.clientWidth
      this.cssH = this.viewport.clientHeight
      this.draw()
    })
    this.observer.observe(this.viewport)
  }

  /** Takes the colours from style.css again after they have changed. */
  recolour() {
    const style = getComputedStyle(this.viewport)
    const colour = (name: string) => style.getPropertyValue(name).trim()
    this.colours = { behind: colour('--stage'), checker: colour('--checker'), edge: colour('--tarmac-ink') }
    this.draw()
  }

  setOriginal(texture: RomTexture, status: StageStatus = 'waiting') {
    this.decodeSeq++
    this.upscaled?.close()
    this.upscaled = null
    if (!this.origCanvas) this.origCanvas = document.createElement('canvas')
    drawPixels(this.origCanvas, texture.source)
    this.origWidth = texture.source.width
    this.origHeight = texture.source.height
    this.setPending(status)
    this.draw()
  }

  setPending(status: StageStatus) {
    if (this.upscaled) return
    this.rightTag.textContent =
      status === 'scaling' ? '4×, upscaling' : status === 'waiting' ? '4×, loading' : '4×, failed'
  }

  /** Shows the right side. `label` names it. Returns false if another texture came first. */
  async setUpscaled(png: Uint8Array<ArrayBuffer>, label = '4×'): Promise<boolean> {
    const seq = ++this.decodeSeq
    const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }))
    if (seq !== this.decodeSeq) {
      bitmap.close()
      return false
    }
    this.upscaled?.close()
    this.upscaled = bitmap
    this.rightTag.textContent = label
    this.draw()
    return true
  }

  /** Fills the window with the picture instead of showing all of it. */
  setCover(cover: boolean) {
    this.stopMoving()
    this.cover = cover
    this.setSplit(0.5)
  }

  /** Drives the kerb in from the right, to show what it does. Any touch of the visitor ends it. */
  reveal(to: number) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return this.setSplit(to)
    const start = performance.now()
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / 1100))
      this.setSplit(1 + (to - 1) * (1 - (1 - t) ** 3))
      this.moving = t < 1 ? requestAnimationFrame(step) : 0
    }
    this.moving = requestAnimationFrame(step)
  }

  private stopMoving() {
    cancelAnimationFrame(this.moving)
    this.moving = 0
  }

  private moveToClientX(clientX: number) {
    const rect = this.viewport.getBoundingClientRect()
    if (rect.width <= 0) return
    this.setSplit((clientX - rect.left) / rect.width)
  }

  private setSplit(ratio: number) {
    this.split = Math.min(1, Math.max(0, ratio))
    const pct = Math.round(this.split * 100)
    if (Number(this.slider.value) !== pct) this.slider.value = String(pct)
    this.kerb.style.left = `${this.split * 100}%`
    this.draw()
  }

  private draw() {
    const w = this.cssW || this.viewport.clientWidth
    const h = this.cssH || this.viewport.clientHeight
    if (w <= 0 || h <= 0) return

    const dpr = Math.min(window.devicePixelRatio || 1, 3)
    const pw = Math.round(w * dpr)
    const ph = Math.round(h * dpr)
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw
      this.canvas.height = ph
    }

    const ctx = this.ctx
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = this.colours.behind
    ctx.fillRect(0, 0, w, h)
    if (!this.origCanvas || !this.origWidth || !this.origHeight) return

    const padX = this.cover ? 0 : 20
    const padTop = this.cover ? 0 : 48
    const padBottom = this.cover ? 0 : h < 320 ? 8 : 20
    const availW = Math.max(1, w - padX * 2)
    const availH = Math.max(1, h - padTop - padBottom)
    let scale = Math[this.cover ? 'max' : 'min'](availW / this.origWidth, availH / this.origHeight)

    // Keep very wide or very tall strips (such as 1024 x 8) thick enough to compare. The kerb runs along tall ones and hides part of them.
    const minSide = this.origHeight > this.origWidth ? 32 : 16
    const small = Math.min(this.origWidth, this.origHeight)
    if (small * scale < minSide) {
      scale = Math.min(minSide / small, Math.max(availW, availH) / small)
    }

    const dw = this.origWidth * scale
    const dh = this.origHeight * scale
    const dx = padX + (availW - dw) / 2
    const dy = padTop + (availH - dh) / 2
    const vx = Math.max(padX, dx)
    const vy = Math.max(padTop, dy)
    const vw = Math.min(padX + availW, dx + dw) - vx
    const vh = Math.min(padTop + availH, dy + dh) - vy

    this.cropNote.hidden = this.cover || (dw <= vw + 1 && dh <= vh + 1)

    const cell = 10
    ctx.save()
    ctx.beginPath()
    ctx.rect(vx, vy, vw, vh)
    ctx.clip()

    ctx.fillStyle = this.colours.checker
    for (let row = 0, y = vy; y < vy + vh; row++, y += cell) {
      for (let x = vx + (row % 2) * cell; x < vx + vw; x += cell * 2) {
        ctx.fillRect(x, y, cell, cell)
      }
    }

    const splitX = Math.round(w * this.split)
    if (splitX > vx) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(vx, vy, Math.min(vw, splitX - vx), vh)
      ctx.clip()
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(this.origCanvas, dx, dy, dw, dh)
      ctx.restore()
    }

    const rx = Math.max(vx, splitX)
    const rw = vx + vw - rx
    if (rw > 0) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(rx, vy, rw, vh)
      ctx.clip()
      if (this.upscaled) {
        ctx.imageSmoothingEnabled = true
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(this.upscaled, dx, dy, dw, dh)
      } else {
        ctx.globalAlpha = 0.35
        ctx.imageSmoothingEnabled = false
        ctx.drawImage(this.origCanvas, dx, dy, dw, dh)
      }
      ctx.restore()
    }

    ctx.restore()

    if (!this.cover && vw >= 2 && vh >= 2) {
      ctx.globalAlpha = 0.35
      ctx.strokeStyle = this.colours.edge
      ctx.lineWidth = 1
      ctx.strokeRect(Math.floor(vx) + 0.5, Math.floor(vy) + 0.5, Math.round(vw) - 1, Math.round(vh) - 1)
      ctx.globalAlpha = 1
    }
  }
}
