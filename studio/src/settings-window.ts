import { backdrop, pageFor, readValues, settings, storageKey, type Values } from './settings.ts'

/** Builds the fields of the Settings window. Every change counts at once and is stored in this browser. */
export class SettingsWindow {
  values: Values
  private readonly fields = new Map<string, HTMLInputElement[]>()
  private readonly changed: () => void

  constructor(root: HTMLElement, reset: HTMLButtonElement, changed: () => void) {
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
      row.className = 'setting-choices'
      const inputs = choices.map(([value, label]) => {
        const input = this.input('radio', value)
        input.name = `setting-${id}`
        input.addEventListener('change', () => { if (input.checked) this.set(id, value) })
        row.append(this.label(input, label))
        return input
      })
      field.append(legend, row)
      this.fields.set(id, inputs)
      if (colour) {
        const input = this.input('color', this.values[`${id}Colour`])
        input.addEventListener('input', () => this.set(`${id}Colour`, input.value))
        const label = this.label(input, colour.label)
        label.classList.add('setting-colour')
        field.append(label)
        this.fields.set(`${id}Colour`, [input])
      }
      root.append(field)
    }
    reset.addEventListener('click', () => {
      this.values = readValues(null)
      this.apply()
      this.store()
    })
    this.apply()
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

  private set(id: string, value: string) {
    this.values = { ...this.values, [id]: value }
    this.apply()
    this.store()
  }

  private apply() {
    const { documentElement: page } = document
    const { data, style } = pageFor(this.values)
    Object.assign(page.dataset, data)
    for (const name of Object.keys(backdrop('#000000'))) {
      if (name in style) page.style.setProperty(name, style[name])
      else page.style.removeProperty(name)
    }
    for (const { id, colour } of settings) {
      for (const input of this.fields.get(id)!) input.checked = input.value === this.values[id]
      if (!colour) continue
      const [input] = this.fields.get(`${id}Colour`)!
      if (input.value !== this.values[`${id}Colour`]) input.value = this.values[`${id}Colour`]
      input.parentElement!.hidden = this.values[id] !== colour.choice
    }
    this.changed()
  }

  private store() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ values: this.values, page: pageFor(this.values) }))
    } catch { /* See above. */ }
  }
}
