import { colours, dragged, drags, pageFor, readValues, settings, storageKey, type Values } from './settings.ts'

/** Builds the fields for the settings, each one in the place `rootOf` gives it. Every change counts at once and is stored in this browser. */
export class SettingsWindow {
  values: Values
  private readonly fields = new Map<string, HTMLInputElement[]>()
  private readonly styled = new Set<string>()
  private readonly changed: () => void

  constructor(rootOf: (id: string) => HTMLElement, reset: HTMLButtonElement, changed: () => void) {
    this.changed = changed
    let stored: string | null = null
    try {
      stored = localStorage.getItem(storageKey)
    } catch { /* The browser does not allow it. The settings then last until the page is closed. */ }
    this.values = readValues(stored)
    for (const { id, name, choices, colour } of settings) {
      const field = document.createElement('fieldset')
      field.className = 'setting'
      field.dataset.setting = id
      const legend = document.createElement('legend')
      legend.textContent = name
      const row = document.createElement('div')
      row.className = id === 'colour' ? 'swatches' : 'segments'
      const inputs = choices.map(([value, label]) => {
        const input = this.input('radio', value)
        input.name = `setting-${id}`
        const choose = () => { if (input.checked) this.choose(id, value) }
        input.addEventListener('change', choose)
        // A layout that is picked already takes back what was dragged.
        if (id === 'layout') input.addEventListener('click', choose)
        const place = this.label(input, label)
        place.dataset.value = value
        if (id === 'size') place.title = `${label} textures`
        if (id === 'colour') {
          place.title = label
          place.style.setProperty('--swatch', colours[value].hex)
          place.style.setProperty('--swatch-ink', pageFor({ ...readValues(null), colour: value }).style['--main-ink'])
        }
        row.append(place)
        return input
      })
      field.append(legend, row)
      this.fields.set(id, inputs)
      if (colour) {
        const input = this.input('color', this.values[`${id}Colour`])
        input.addEventListener('input', () => this.set({ [`${id}Colour`]: input.value }))
        const label = this.label(input, colour.label)
        label.className = 'setting-colour'
        field.append(label)
        this.fields.set(`${id}Colour`, [input])
      }
      rootOf(id).append(field)
    }
    reset.addEventListener('click', () => this.set(readValues(null)))
    this.apply()
    // An earlier version stored something else, and early.js would show that at every visit.
    if (stored && stored !== this.text()) this.store()
    window.addEventListener('storage', e => {
      if (e.key !== storageKey && e.key !== null) return
      this.values = readValues(e.newValue)
      this.apply()
    })
  }

  private text() {
    return JSON.stringify({ values: this.values, page: pageFor(this.values) })
  }

  /** While something is dragged, only the page changes. `done` stores it. No percentage takes it back. */
  drag(id: string, percent: number | null, done: boolean) {
    this.values = { ...this.values, [id]: percent === null ? '' : dragged(id, percent) }
    this.apply()
    if (done) this.store()
  }

  /** Takes over settings from a file. */
  restore(values: Values) {
    this.set(values)
  }

  private choose(id: string, value: string) {
    this.set({ [id]: value, ...(id === 'layout' && Object.fromEntries(Object.keys(drags).map(id => [id, '']))) })
  }

  private input(type: string, value: string) {
    const input = document.createElement('input')
    input.type = type
    input.value = value
    input.autocomplete = 'off'
    return input
  }

  private label(input: HTMLInputElement, text: string) {
    const label = document.createElement('label')
    const span = document.createElement('span')
    span.textContent = text
    label.append(input, span)
    return label
  }

  private set(change: Values) {
    this.values = { ...this.values, ...change }
    this.apply()
    this.store()
  }

  private apply() {
    const { documentElement: page } = document
    const { data, style } = pageFor(this.values)
    Object.assign(page.dataset, data)
    // early.js may have set some of them before.
    for (const name of [...this.styled, ...page.style]) if (name.startsWith('--') && name !== '--bar' && !(name in style)) page.style.removeProperty(name)
    this.styled.clear()
    for (const name in style) {
      page.style.setProperty(name, style[name])
      this.styled.add(name)
    }
    const moved = Object.keys(drags).some(id => this.values[id])
    for (const { id, colour } of settings) {
      for (const input of this.fields.get(id)!) input.checked = input.value === this.values[id] && !(id === 'layout' && moved)
      if (!colour) continue
      const [input] = this.fields.get(`${id}Colour`)!
      if (input.value !== this.values[`${id}Colour`]) input.value = this.values[`${id}Colour`]
      input.parentElement!.hidden = this.values[id] !== colour.choice
    }
    this.changed()
  }

  private store() {
    try {
      localStorage.setItem(storageKey, this.text())
    } catch { /* See above. */ }
  }
}
