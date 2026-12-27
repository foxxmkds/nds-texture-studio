import { starts, tint, type Look, type LookName } from './look.ts'
import { drawPixels } from './stage.ts'
import type { RomTexture } from './textures.ts'

type Options = {
  /** The visitor picked a look or moved a slider. */
  change: (look: Look) => void
  /** The look counts for this texture only, or for the whole pack again. */
  scope: (one: boolean) => void
}
export type LookState = {
  texture: RomTexture
  look: Look
  plants: boolean
  one: boolean
  /** The texture has the visitor's own image, which never gets a look. */
  mine: boolean
  disabled: boolean
}

/** The looks with a small picture each, the two sliders, and what they count for. */
export class LookPanel {
  private readonly fields: HTMLFieldSetElement
  private readonly names: HTMLInputElement[]
  private readonly scopes: HTMLInputElement[]
  private readonly sliders: Record<'strength' | 'detail', HTMLInputElement>
  private readonly scope: HTMLElement
  private readonly note: HTMLElement
  private look: Look = starts.none
  private pictured: RomTexture | null = null

  constructor(root: HTMLElement, { change, scope }: Options) {
    const one = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!
    this.fields = one('fieldset')
    this.names = [...root.querySelectorAll<HTMLInputElement>('[name="look"]')]
    this.scopes = [...root.querySelectorAll<HTMLInputElement>('[name="look-scope"]')]
    this.sliders = { strength: one('#look-strength'), detail: one('#look-detail') }
    this.scope = one('.look-scope')
    this.note = one('.look-note')
    // Safari doesn't count arrow keys in a radio group as keyboard focus.
    root.addEventListener('keydown', () => root.classList.add('by-key'))
    root.addEventListener('pointerdown', () => root.classList.remove('by-key'))
    for (const radio of this.names) radio.addEventListener('change', () => { if (radio.checked) change({ ...starts[radio.value as LookName] }) })
    for (const radio of this.scopes) radio.addEventListener('change', () => { if (radio.checked) scope(radio.value === 'one') })
    for (const part of ['strength', 'detail'] as const) {
      this.sliders[part].addEventListener('input', () => change({ ...this.look, [part]: Number(this.sliders[part].value) }))
    }
  }

  show({ texture, look, plants, one, mine, disabled }: LookState) {
    this.look = look
    this.fields.disabled = disabled || mine
    this.scope.hidden = mine
    this.note.hidden = !mine
    for (const radio of this.names) radio.checked = radio.value === look.name
    for (const radio of this.scopes) radio.checked = (radio.value === 'one') === one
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
