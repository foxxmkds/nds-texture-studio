import { cleanName, nameLength, readFilter } from './filters.ts'
import type { Filter } from './look.ts'
import { readValues, type Values } from './settings.ts'

/** The order of a filter's values in a link, after its name. It must never change, so that old links keep working. */
const parts = ['base', 'baseStrength', 'brightness', 'contrast', 'colour', 'warmth', 'hue', 'tint', 'tintColour', 'strength', 'detail'] as const
const mark = '#filters='
/** More than this is not read, so that a file or link cannot stop the page. */
const most = 1000

/** `missing` could not be read, for example because the end of a link was cut off. */
export type Brought = { filters: Filter[]; missing: number }

/** Also what encodeURIComponent leaves alone, because chats cut links at brackets and dots, and ~ stands between the values. */
const encode = (name: string) => encodeURIComponent(name).replace(/[!'()*~._]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)

/** An address that brings filters along. What is behind the # stays in the browser and is never sent to a server. */
export function linkFor(page: string, filters: Filter[]): string {
  const list = filters.map(f => [encode(f.name), ...parts.map(part => String(f[part]).replace('#', ''))].join('~'))
  return `${page.replace(/#.*/s, '')}${mark}${list.join(';')}`
}

const brought = (all: unknown[], read: (from: unknown) => Filter | null): Brought => {
  const filters = all.slice(0, most).flatMap(from => read(from) ?? [])
  return { filters, missing: all.length - filters.length }
}

/** The filters in an address, or null if it is not such a link. */
export function filtersInLink(hash: string): Brought | null {
  if (!hash.startsWith(mark)) return null
  return brought(hash.slice(mark.length).split(';'), text => {
    const [name, ...values] = String(text).split('~')
    if (values.length < parts.length) return null
    try {
      const stored = Object.fromEntries(parts.map((part, i) => [part, part === 'base' ? values[i] : part === 'tintColour' ? `#${values[i]}` : values[i] && Number(values[i])]))
      return readFilter({ ...stored, id: 'own-0', name: decodeURIComponent(name) })
    } catch { // The name is damaged.
      return null
    }
  })
}

/** Everything the visitor has made here, to keep it or to take it to another device. */
export const backupFor = (filters: Filter[], settings: Values) =>
  JSON.stringify({ page: 'NDS Texture Studio', version: 1, filters, settings }, null, 2)

/** What a file holds, or null if this page has not made it. */
export function readBackup(text: string): (Brought & { settings: Values | null }) | null {
  let from: { page?: unknown; filters?: unknown; settings?: unknown } | null
  try {
    from = JSON.parse(text)
  } catch {
    return null
  }
  if (!from || from.page !== 'NDS Texture Studio') return null
  return {
    ...brought(Array.isArray(from.filters) ? from.filters : [], readFilter),
    settings: from.settings && typeof from.settings === 'object' ? readValues(JSON.stringify({ values: from.settings })) : null,
  }
}

const valuesOf = ({ id: _, name: __, ...rest }: Filter) => JSON.stringify(Object.entries(rest).sort())
/** A name without the number it got from newOnes, and as short as such a number makes it. */
const stem = (name: string) => name.replace(/( \d+)+$/, '').slice(0, 18).trim()

/** The filters the visitor does not have yet. They get a new id and a name that is free, so none of the visitor's own is ever replaced. */
export function newOnes(from: Filter[], mine: Filter[], newId: () => string): Filter[] {
  // Filters can go back and forth between two devices, and get a number on either.
  const known = new Set(mine.map(f => stem(f.name) + valuesOf(f)))
  const seen = new Set<string>()
  const taken = new Set(mine.map(f => f.name))
  return from.flatMap(filter => {
    const values = valuesOf(filter)
    if (known.has(stem(filter.name) + values) || seen.has(filter.name + values)) return []
    seen.add(filter.name + values)
    let { name } = filter
    for (let n = 2; taken.has(name); n++) name = `${cleanName(filter.name.replace(/ \d+$/, ''), nameLength - 1 - String(n).length)} ${n}`
    taken.add(name)
    return { ...filter, id: newId(), name }
  })
}
