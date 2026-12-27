import { startOf, starts, tint, type BaseLook, type Filter, type Look } from './look.ts'
import { drawPixels } from './stage.ts'
import type { RomTexture } from './textures.ts'

type Options = {
  /** The visitor picked a look or moved a slider. It counts for the texture in the comparison. */
  change: (look: Look) => void
  /** How a look begins when it is picked. */
  start: (name: string) => Look
  /** The whole pack gets the look of this texture. */
  usePack: () => void
  undoPack: () => void
  newFilter: () => void
  editFilter: () => void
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
  private names: HTMLInputElement[]
  private readonly sliders: Record<'strength' | 'detail', HTMLInputElement>
  private readonly pack: HTMLElement
  private readonly use: HTMLButtonElement
  private readonly undo: HTMLButtonElement
  private readonly note: HTMLElement
  private readonly add: HTMLButtonElement
  private readonly edit: HTMLButtonElement
  private readonly pick: (radio: HTMLInputElement) => void
  private filters: Filter[] = []
  private look: Look = starts.none
  private pictured: RomTexture | null = null

  constructor(root: HTMLElement, { change, start, usePack, undoPack, newFilter, editFilter }: Options) {
    const one = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!
    this.fields = one('fieldset')
    this.names = [...root.querySelectorAll<HTMLInputElement>('[name="look"]')]
    this.sliders = { strength: one('#look-strength'), detail: one('#look-detail') }
    this.pack = one('.look-pack')
    this.use = one('#use-for-pack')
    this.undo = one('#undo-pack')
    this.note = one('.look-note')
    this.add = one('#new-filter')
    this.edit = one('#edit-filter')
    // Safari doesn't count arrow keys in a radio group as keyboard focus.
    root.addEventListener('keydown', () => root.classList.add('by-key'))
    root.addEventListener('pointerdown', () => root.classList.remove('by-key'))
    this.pick = radio => radio.addEventListener('change', () => { if (radio.checked) change({ ...start(radio.value) }) })
    this.names.forEach(this.pick)
    this.add.addEventListener('click', newFilter)
    this.edit.addEventListener('click', editFilter)
    this.use.addEventListener('click', usePack)
    this.undo.addEventListener('click', undoPack)
    for (const part of ['strength', 'detail'] as const) {
      this.sliders[part].addEventListener('input', () => change({ ...this.look, [part]: Number(this.sliders[part].value) }))
    }
  }

  /** Puts the visitor's own filters behind the looks of the page. */
  setFilters(filters: Filter[]) {
    this.filters = filters
    this.pictured = null
    this.names = this.names.filter(radio => {
      if (Object.hasOwn(starts, radio.value)) return true
      radio.parentElement!.remove()
      return false
    })
    for (const { id, name } of filters) {
      const label = document.createElement('label')
      label.className = 'look-name'
      label.title = name
      const radio = document.createElement('input')
      radio.type = 'radio'
      radio.name = 'look'
      radio.value = id
      radio.autocomplete = 'off'
      const canvas = document.createElement('canvas')
      canvas.setAttribute('aria-hidden', 'true')
      const text = document.createElement('span')
      text.textContent = name
      label.append(radio, canvas, text)
      this.add.before(label)
      this.names.push(radio)
      this.pick(radio)
    }
  }

  focus() {
    const radio = this.names.find(radio => radio.checked)
    radio?.focus({ preventScroll: true })
    radio?.parentElement!.scrollIntoView({ block: 'nearest' })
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
    this.edit.hidden = !look.filter
    if (focused === this.use && asPack && canUndo) this.undo.focus({ preventScroll: true })
    if (focused === this.undo && !canUndo) {
      if (asPack) this.focus()
      else this.use.focus({ preventScroll: true })
    }
    for (const part of ['strength', 'detail'] as const) {
      const slider = this.sliders[part]
      if (Number(slider.value) !== look[part]) slider.value = String(look[part])
      slider.nextElementSibling!.textContent = String(look[part])
    }
    this.sliders.strength.disabled = look.name === 'none'
    if (texture === this.pictured) return
    this.pictured = texture
    for (const radio of this.names) {
      drawPixels(radio.parentElement!.querySelector('canvas')!, tint(texture.source, this.startFor(radio.value), plants))
    }
  }
  private startFor(name: string): Look {
    const filter = this.filters.find(f => f.id === name)
    return filter ? startOf(filter) : starts[name as BaseLook]
  }
}
