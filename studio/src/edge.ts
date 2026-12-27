type Options = {
  /** The size it stands for, in percent, as it is on the page now. */
  now: () => number
  /** The size, in percent, that puts the edge at a place in the window. */
  at: (x: number, y: number) => number
  /** `null` goes back to the size it had before anything was dragged. */
  set: (percent: number | null, done: boolean) => void
  range: [least: number, most: number]
}

/** An edge between two areas that can be dragged, with a mouse, a finger or the arrow keys. */
export class Edge {
  private readonly root: HTMLElement
  private readonly options: Options

  constructor(root: HTMLElement, options: Options) {
    this.root = root
    this.options = options
    const upright = root.getAttribute('aria-orientation') === 'vertical'
    root.setAttribute('aria-valuemin', String(options.range[0]))
    root.setAttribute('aria-valuemax', String(options.range[1]))

    // Without this, Safari selects the text of the page along the way.
    root.addEventListener('mousedown', e => {
      e.preventDefault()
      root.focus({ preventScroll: true })
    })
    let grip: { id: number; dx: number; dy: number; last: number | null } | null = null
    root.addEventListener('pointerdown', e => {
      if (!e.isPrimary || (e.pointerType === 'mouse' && (e.button !== 0 || e.ctrlKey))) return
      const { left, top } = root.getBoundingClientRect()
      grip = { id: e.pointerId, dx: e.clientX - left, dy: e.clientY - top, last: null }
      root.setPointerCapture(e.pointerId)
      root.classList.add('is-dragging')
    })
    root.addEventListener('pointermove', e => {
      if (e.pointerId !== grip?.id) return
      grip.last = options.at(e.clientX - grip.dx, e.clientY - grip.dy)
      options.set(grip.last, false)
      this.tell()
    })
    const end = (e: PointerEvent) => {
      if (e.pointerId !== grip?.id) return
      if (grip.last !== null) options.set(grip.last, true)
      grip = null
      root.classList.remove('is-dragging')
    }
    root.addEventListener('pointerup', end)
    root.addEventListener('pointercancel', end)
    root.addEventListener('lostpointercapture', end)
    root.addEventListener('dblclick', () => {
      options.set(null, true)
      this.tell()
    })
    root.addEventListener('keydown', e => {
      const { range: [least, most] } = options
      // The right side grows when its edge goes left. The comparison grows when its edge goes down.
      const steps: Record<string, number> = upright ? { ArrowLeft: 2, ArrowRight: -2 } : { ArrowUp: -2, ArrowDown: 2 }
      const next = e.key === 'Home' ? least : e.key === 'End' ? most : e.key in steps ? options.now() + steps[e.key] : null
      if (next === null || e.ctrlKey || e.metaKey || e.altKey) return
      e.preventDefault()
      options.set(next, true)
      this.tell()
    })
    root.addEventListener('focus', () => this.tell())
    new ResizeObserver(() => this.tell()).observe(root)
  }

  private tell() {
    const { now, range: [least, most] } = this.options
    this.root.setAttribute('aria-valuenow', String(Math.round(Math.min(most, Math.max(least, now())))))
  }
}
