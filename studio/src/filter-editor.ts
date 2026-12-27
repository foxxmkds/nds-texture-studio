import { ranges, type Part } from './filters.ts'
import type { Filter } from './look.ts'

type Options = {
  /** A slider or the colour was moved. The name only counts at the end. */
  change: (change: Partial<Filter>) => void
  done: () => void
  cancel: () => void
  remove: () => void
}

/** The sliders of an own filter. They stand where the looks are while it is changed. */
export class FilterEditor {
  private readonly root: HTMLFormElement
  private readonly nameField: HTMLInputElement
  private readonly colour: HTMLInputElement
  private readonly removeButton: HTMLButtonElement
  private readonly note: HTMLElement
  private readonly sliders = new Map<Part, HTMLInputElement>()

  constructor(root: HTMLFormElement, { change, done, cancel, remove }: Options) {
    const one = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!
    this.root = root
    this.nameField = one('#filter-name')
    this.colour = one('#filter-tint-colour')
    this.removeButton = one('#delete-filter')
    this.note = one('#filter-note')
    for (const part of Object.keys(ranges) as Part[]) {
      const slider = one<HTMLInputElement>(`#filter-${part}`)
      ;[slider.min, slider.max] = ranges[part].map(String)
      slider.addEventListener('input', () => change({ [part]: Number(slider.value) }))
      this.sliders.set(part, slider)
    }
    // A colour does nothing at 0, so picking one also turns the tint on.
    this.colour.addEventListener('input', () => {
      const tint = this.sliders.get('tint')!
      change({ tintColour: this.colour.value, ...(Number(tint.value) ? {} : { tint: 30 }) })
    })
    root.addEventListener('submit', e => {
      e.preventDefault()
      done()
    })
    one('#cancel-filter').addEventListener('click', cancel)
    this.removeButton.addEventListener('click', remove)
  }

  get name() {
    return this.nameField.value
  }

  /** `stored` filters can be deleted, new ones only cancelled. */
  open(name: string, stored: boolean) {
    this.nameField.value = name
    this.removeButton.hidden = !stored
    this.root.hidden = false
    this.nameField.focus({ preventScroll: true })
    this.nameField.scrollIntoView({ block: 'nearest' })
    this.nameField.select()
  }

  close() {
    this.root.hidden = true
  }

  show(filter: Filter, note = '') {
    for (const [part, slider] of this.sliders) {
      const value = filter[part]
      if (Number(slider.value) !== value) slider.value = String(value)
      slider.nextElementSibling!.textContent = ranges[part][0] < 0 && value > 0 ? `+${value}` : String(value).replace('-', '−')
    }
    if (this.colour.value !== filter.tintColour) this.colour.value = filter.tintColour
    this.note.textContent = note
    this.note.hidden = !note
  }
}
