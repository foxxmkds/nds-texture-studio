import { starts, tint, type Look, type LookName } from './look.ts'
import { drawPixels } from './stage.ts'
import type { RomTexture } from './textures.ts'

type Options = {
  /** The visitor picked a look or moved a slider. It counts for the texture in the comparison. */
  change: (look: Look) => void
  /** How a look begins when it is picked. */
  start: (name: LookName) => Look
  /** The whole pack gets the look of this texture. */
  usePack: () => void
  undoPack: () => void
}
export type LookState = {
  texture: RomTexture
  look: Look
  plants: boolean
  /** The whole pack has the same look. */
  asPack: boolean
  canUndo: boolean
  /** The texture has the visitor's own image, which never gets a look. */
  mine: boolean
  disabled: boolean
}

/** The looks with a small picture each, the two sliders, and the button for the whole pack. */
export class LookPanel {
  private readonly fields: HTMLFieldSetElement
  private readonly names: HTMLInputElement[]
  private readonly sliders: Record<'strength' | 'detail', HTMLInputElement>
  private readonly pack: HTMLElement
  private readonly use: HTMLButtonElement
  private readonly undo: HTMLButtonElement
  private readonly note: HTMLElement
  private look: Look = starts.none
  private pictured: RomTexture | null = null

  constructor(root: HTMLElement, { change, start, usePack, undoPack }: Options) {
    const one = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!
    this.fields = one('fieldset')
    this.names = [...root.querySelectorAll<HTMLInputElement>('[name="look"]')]
    this.sliders = { strength: one('#look-strength'), detail: one('#look-detail') }
    this.pack = one('.look-pack')
    this.use = one('#use-for-pack')
    this.undo = one('#undo-pack')
    this.note = one('.look-note')
    // Safari doesn't count arrow keys in a radio group as keyboard focus.
    root.addEventListener('keydown', () => root.classList.add('by-key'))
    root.addEventListener('pointerdown', () => root.classList.remove('by-key'))
    for (const radio of this.names) radio.addEventListener('change', () => { if (radio.checked) change({ ...start(radio.value as LookName) }) })
    this.use.addEventListener('click', usePack)
    this.undo.addEventListener('click', undoPack)
    for (const part of ['strength', 'detail'] as const) {
      this.sliders[part].addEventListener('input', () => change({ ...this.look, [part]: Number(this.sliders[part].value) }))
    }
  }

  show({ texture, look, plants, asPack, canUndo, mine, disabled }: LookState) {
    this.look = look
    this.fields.disabled = disabled || mine
    this.pack.hidden = mine
    this.note.hidden = !mine
    for (const radio of this.names) radio.checked = radio.value === look.name
    // The focus must not get lost when a button goes away.
    const focused = document.activeElement
    this.use.disabled = asPack
    this.undo.hidden = !canUndo
    if (focused === this.use && asPack && canUndo) this.undo.focus({ preventScroll: true })
    if (focused === this.undo && !canUndo) (asPack ? this.names.find(radio => radio.value === look.name)! : this.use).focus({ preventScroll: true })
    for (const part of ['strength', 'detail'] as const) {
      const slider = this.sliders[part]
      if (Number(slider.value) !== look[part]) slider.value = String(look[part])
      slider.nextElementSibling!.textContent = String(look[part])
    }
    this.sliders.strength.disabled = look.name === 'none'
    if (texture === this.pictured) return
    this.pictured = texture
    for (const radio of this.names) {
      drawPixels(radio.parentElement!.querySelector('canvas')!, tint(texture.source, starts[radio.value as LookName], plants))
    }
  }
}
