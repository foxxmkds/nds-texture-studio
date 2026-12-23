import { courses, sharedGroup } from './mkds.ts'

type Options = {
  /** The visitor ticked something. */
  change: (ticked?: string) => void
  /** The visitor wants to see the textures of a course. */
  view: (group: string) => void
}
type Cup = { box: HTMLInputElement; state: HTMLElement; chosen: HTMLElement; list: HTMLElement; names: string[] }

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = '') => {
  const e = document.createElement(tag)
  e.className = className
  e.textContent = text
  return e
}
const cupTitle = (cup: string) => (cup === 'Battle' ? 'Battle courses' : cup === 'Other' ? 'Other scenes' : `${cup} Cup`)

/** The list of courses. Cups are closed until they are opened. */
export class Rail {
  readonly selected = new Set<string>()
  readonly groups: string[] = []
  private readonly root: HTMLElement
  private readonly options: Options
  private readonly boxes = new Map<string, HTMLInputElement>()
  private readonly rows = new Map<string, HTMLElement>()
  private readonly cups: Cup[] = []

  constructor(root: HTMLElement, options: Options) {
    this.root = root
    this.options = options
  }

  /** `counts` holds the textures of each group. Games other than Mario Kart DS have a single group. */
  build(counts: Map<string, number>, selected: string[]) {
    this.root.replaceChildren()
    this.selected.clear()
    this.groups.length = this.cups.length = 0
    this.boxes.clear()
    this.rows.clear()
    for (const name of selected) this.selected.add(name)
    const row = (name: string) => this.row(name, counts.get(name)!)
    const named = new Set(courses.flatMap(c => c.courses))
    for (const name of counts.keys()) if (!named.has(name)) this.root.append(row(name))
    for (const { cup, courses: all } of courses) {
      const names = all.filter(name => counts.has(name))
      if (!names.length) continue
      const title = cupTitle(cup)
      const list = element('div', 'cup-courses')
      list.id = `cup-${cup.toLowerCase()}`
      list.hidden = true
      list.setAttribute('role', 'group')
      list.setAttribute('aria-label', title)
      list.append(...names.map(row))
      const head = element('div', 'row cup-head')
      const box = element('input', 'row-box')
      box.type = 'checkbox'
      box.setAttribute('aria-label', `All of ${title}`)
      box.addEventListener('change', () => {
        this.set(names, box.checked)
        this.options.change()
      })
      const button = element('button', 'row-name cup-name', title)
      button.type = 'button'
      button.setAttribute('aria-expanded', 'false')
      button.setAttribute('aria-controls', list.id)
      const state = element('span', 'row-count')
      const chosen = element('span', 'cup-chosen')
      button.append(' ', state, ' ', chosen)
      button.addEventListener('click', () => {
        list.hidden = !list.hidden
        button.setAttribute('aria-expanded', String(!list.hidden))
        this.update()
      })
      head.append(box, button)
      const wrap = element('div', 'cup')
      wrap.append(head, list)
      this.root.append(wrap)
      this.cups.push({ box, state, chosen, list, names })
    }
    this.update()
  }

  setAll(on: boolean) {
    this.set(this.groups, on)
  }

  setDisabled(disabled: boolean) {
    for (const box of [...this.boxes.values(), ...this.cups.map(c => c.box)]) box.disabled = disabled
  }

  /** Marks the group whose textures are on the sheet. */
  setViewed(group: string) {
    for (const [name, row] of this.rows) {
      const on = name === group
      row.classList.toggle('is-viewed', on)
      row.querySelector('button')?.setAttribute('aria-current', String(on))
    }
  }

  private set(names: string[], on: boolean) {
    for (const name of names) {
      if (on) this.selected.add(name)
      else this.selected.delete(name)
    }
    this.update()
  }

  private update() {
    for (const [name, box] of this.boxes) box.checked = this.selected.has(name)
    for (const { box, state, chosen, list, names } of this.cups) {
      const ticked = names.filter(name => this.selected.has(name))
      const on = ticked.length
      box.checked = on === names.length
      box.indeterminate = on > 0 && on < names.length
      state.textContent = on ? `${on} of ${names.length}` : ''
      chosen.textContent = ticked.join(', ')
      chosen.hidden = !list.hidden || !box.indeterminate // A closed cup still says what is in it.
    }
  }

  private row(name: string, count: number) {
    const row = element('div', name === sharedGroup ? 'row row-shared' : 'row')
    const box = element('input', 'row-box')
    box.type = 'checkbox'
    box.value = name
    box.setAttribute('aria-label', `${name}, ${count} ${count === 1 ? 'texture' : 'textures'}`)
    box.addEventListener('change', () => {
      this.set([name], box.checked)
      this.options.change(box.checked ? name : undefined)
    })
    const button = element('button', 'row-name', name)
    button.type = 'button'
    button.title = `Show the textures of ${name}`
    button.append(' ', element('span', 'row-count', String(count)))
    button.addEventListener('click', () => this.options.view(name))
    row.append(box, button)
    this.groups.push(name)
    this.boxes.set(name, box)
    this.rows.set(name, row)
    return row
  }
}
