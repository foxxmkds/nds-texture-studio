import { starts, type BaseLook, type Filter } from './look.ts'

export const filtersKey = 'nds-texture-studio-filters'
export const nameLength = 24

/** Everything the editor has a slider for, with the lowest and highest value. */
export const ranges = {
  brightness: [-100, 100],
  contrast: [-100, 100],
  colour: [-100, 100],
  warmth: [-100, 100],
  hue: [-180, 180],
  tint: [0, 100],
  strength: [0, 100],
  detail: [0, 100],
} as const
export type Part = keyof typeof ranges

export const plainFilter: Omit<Filter, 'id' | 'name'> = {
  base: 'none', baseStrength: 100, brightness: 0, contrast: 0, colour: 0, warmth: 0, hue: 0, tint: 0, tintColour: '#ff8a3c', strength: 100, detail: 0,
}

/** A name in one line that is not too long. Half an emoji, as at a cut end, goes. */
export const cleanName = (name: unknown, length = nameLength) =>
  typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, length).replace(/\p{Surrogate}/gu, '').trim() : ''

/** A filter as it was stored, or null if it is something else. Values that make no sense are as they start. */
export function readFilter(stored: unknown): Filter | null {
  if (!stored || typeof stored !== 'object') return null
  const from = stored as Record<string, unknown>
  const name = cleanName(from.name)
  if (typeof from.id !== 'string' || !/^own-[a-z0-9]{1,40}$/.test(from.id) || !name) return null
  const number = (value: unknown, low: number, high: number, start: number) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, Math.round(value))) : start
  const filter: Filter = { ...plainFilter, id: from.id, name }
  if (typeof from.base === 'string' && Object.hasOwn(starts, from.base)) filter.base = from.base as BaseLook
  filter.baseStrength = number(from.baseStrength, 0, 100, 100)
  for (const part of Object.keys(ranges) as Part[]) filter[part] = number(from[part], ranges[part][0], ranges[part][1], plainFilter[part])
  if (typeof from.tintColour === 'string' && /^#[0-9a-f]{6}$/.test(from.tintColour)) filter.tintColour = from.tintColour
  return filter
}

export function readFilters(text: string | null | undefined): Filter[] {
  let list: unknown
  try {
    list = JSON.parse(text ?? '')
  } catch { /* Nothing was stored, or something else. */ }
  if (!Array.isArray(list)) return []
  const filters = new Map<string, Filter>()
  for (const stored of list) {
    const filter = readFilter(stored)
    if (filter) filters.set(filter.id, filter)
  }
  return [...filters.values()]
}

/** The name as typed, or the next free one of "My filter", "My filter 2" and so on. */
export function filterName(typed: string, others: Filter[]): string {
  const name = cleanName(typed)
  if (name) return name
  const taken = new Set(others.map(f => f.name))
  for (let n = 1; ; n++) {
    const free = n === 1 ? 'My filter' : `My filter ${n}`
    if (!taken.has(free)) return free
  }
}

export const sameFilter = (a: Filter, b: Filter) => (Object.keys(a) as (keyof Filter)[]).every(part => a[part] === b[part])

export function loadFilters(): Filter[] {
  try {
    return readFilters(localStorage.getItem(filtersKey))
  } catch { // The browser does not allow it. Filters then last until the page is closed.
    return []
  }
}

/** Stores new filters, all at once, because other tabs read the list after every change. Returns false if the browser does not store them. */
export function storeNew(filters: Filter[]): boolean {
  try {
    localStorage.setItem(filtersKey, JSON.stringify([...readFilters(localStorage.getItem(filtersKey)), ...filters]))
    return true
  } catch {
    return false
  }
}

/** Stores one filter, or removes it. Filters that another tab has stored stay. Returns false if the browser does not store it. */
export function storeFilter(id: string, filter: Filter | null): boolean {
  try {
    const list = readFilters(localStorage.getItem(filtersKey))
    const at = list.findIndex(f => f.id === id)
    if (at >= 0) list.splice(at, 1, ...(filter ? [filter] : []))
    else if (filter) list.push(filter)
    localStorage.setItem(filtersKey, JSON.stringify(list))
    return true
  } catch {
    return false
  }
}
