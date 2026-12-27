export type Setting = {
  id: string
  name: string
  choices: [value: string, label: string][]
  start: string
  /** One choice can come with a colour field. Its value is stored under the id with "Colour" added. */
  colour?: { choice: string; label: string; start: string }
}
export type Values = Record<string, string>

/** Sixteen favourite colours, as in the setup of the console. The page takes everything else from the chosen one. */
export const colours: Record<string, { name: string; hex: string }> = {
  slate: { name: 'Slate', hex: '#57758c' },
  brown: { name: 'Brown', hex: '#a5501e' },
  red: { name: 'Red', hex: '#dc3033' },
  pink: { name: 'Pink', hex: '#f596d8' },
  orange: { name: 'Orange', hex: '#f58f1e' },
  yellow: { name: 'Yellow', hex: '#f5d327' },
  lime: { name: 'Lime', hex: '#abdf2b' },
  green: { name: 'Green', hex: '#35c748' },
  forest: { name: 'Forest', hex: '#1a6b2f' },
  mint: { name: 'Mint', hex: '#4fd6a0' },
  sky: { name: 'Sky', hex: '#3db8f2' },
  blue: { name: 'Blue', hex: '#1257c4' },
  navy: { name: 'Navy', hex: '#23318f' },
  violet: { name: 'Violet', hex: '#7a2fd0' },
  magenta: { name: 'Magenta', hex: '#b81fc4' },
  rose: { name: 'Rose', hex: '#d81b72' },
}

/** Each one sets `data-<id>` on the page, for style.css and app.ts to use. */
export const settings: Setting[] = [
  { id: 'colour', name: 'Colour', choices: Object.entries(colours).map(([id, { name }]) => [id, name]), start: 'red' },
  { id: 'page', name: 'Page', choices: [['light', 'Light'], ['dark', 'Dark']], start: 'dark' },
  {
    id: 'backdrop',
    name: 'Behind the textures',
    choices: [['match', 'Auto'], ['dark', 'Dark'], ['light', 'Light'], ['own', 'Own']],
    start: 'match',
    colour: { choice: 'own', label: 'Your colour', start: '#6d5a80' },
  },
  { id: 'layout', name: 'More room for', choices: [['textures', 'Textures'], ['both', 'Both'], ['comparison', 'Comparison']], start: 'both' },
  { id: 'size', name: 'Texture size', choices: [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']], start: 'medium' },
]

/** What the visitor drags: the width of the right side and the height of the comparison, in percent. Empty until then. */
export const drags: Record<string, [least: number, most: number]> = { side: [20, 65], split: [12, 85] }

export const storageKey = 'nds-texture-studio'

/** What the first version stored as `colours`. */
const older: Record<string, Values> = { green: { colour: 'forest', page: 'light' }, blue: { colour: 'blue', page: 'light' } }

/** The stored choices. Whatever is missing or makes no sense is as it starts. */
export function readValues(text: string | null | undefined): Values {
  let stored: Record<string, unknown> = {}
  try {
    const { values } = JSON.parse(text ?? '')
    if (values && typeof values === 'object') stored = values
  } catch { /* Nothing was stored, or something else. */ }
  if (typeof stored.colours === 'string' && Object.hasOwn(older, stored.colours)) stored = { ...older[stored.colours], ...stored }
  const values: Values = {}
  for (const { id, choices, start, colour } of settings) {
    values[id] = choices.find(([value]) => value === stored[id])?.[0] ?? start
    if (!colour) continue
    const own = stored[`${id}Colour`]
    values[`${id}Colour`] = typeof own === 'string' && /^#[0-9a-f]{6}$/.test(own) ? own : colour.start
  }
  for (const id in drags) values[id] = typeof stored[id] === 'string' && stored[id] ? dragged(id, Number(stored[id])) : ''
  return values
}

/** A dragged size as it is stored. */
export function dragged(id: string, percent: number): string {
  const [least, most] = drags[id]
  return Number.isFinite(percent) ? String(Math.round(Math.min(most, Math.max(least, percent)) * 10) / 10) : ''
}

const channels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))

function mix(from: string, to: string, part: number): string {
  const [a, b] = [channels(from), channels(to)]
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * part).toString(16).padStart(2, '0')).join('')}`
}

/** How bright a colour looks, from 0 to 1, as the WCAG defines it. */
export function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map(v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

/** The variables of style.css for a colour behind the textures. Black or white is always readable on it. */
export function backdrop(colour: string): Record<string, string> {
  const ink = contrast(colour, '#ffffff') >= contrast(colour, '#000000') ? '#ffffff' : '#000000'
  return { '--tarmac': colour, '--stage': colour, '--checker': mix(colour, ink, 0.1), '--tarmac-ink': ink, '--selection': ink }
}

/** The surfaces in style.css that text and lines in the favourite colour stand on, with the contrast they need. */
const surfaces: Record<string, [string, number][]> = {
  light: [['#f7f8f9', 4.5], ['#e7ebee', 4.5], ['#c9cfd4', 3]],
  dark: [['#2a2c2f', 3], ['#1c1e20', 3]],
}

/** The variables of style.css for a favourite colour. Yellow text on white cannot be read, so text gets a darker shade. */
export function favourite(colour: string, page: string): Record<string, string> {
  const { hex } = colours[colour]
  const readable = (towards: string) => {
    let part = 0
    while (part < 1 && surfaces[page].some(([surface, least]) => contrast(mix(hex, towards, part), surface) < least)) part += 0.02
    return mix(hex, towards, part)
  }
  const ink = contrast(hex, '#ffffff') >= 4.5 ? '#ffffff' : '#14171a'
  const edge = readable(page === 'light' ? '#000000' : '#ffffff')
  return {
    '--main': hex,
    '--main-ink': ink,
    '--main-deep': ink === '#ffffff' ? mix(hex, '#000000', 0.22) : mix(hex, '#ffffff', 0.3),
    '--main-edge': edge,
    '--accent': page === 'light' ? edge : '#f3f3f1',
    '--accent-deep': page === 'light' ? mix(edge, '#000000', 0.25) : '#ffffff',
  }
}

/** What the choices set on the page itself. public/early.js puts the same there before anything is drawn. */
export function pageFor(values: Values): { data: Values; style: Record<string, string> } {
  return {
    data: { ...Object.fromEntries(settings.map(({ id }) => [id, values[id]])), split: values.split ? 'own' : 'auto' },
    style: {
      ...favourite(values.colour, values.page),
      ...(values.backdrop === 'own' && backdrop(values.backdropColour)),
      ...(values.side && { '--side-share': `${values.side}vw` }),
      ...(values.split && { '--split': `${values.split}cqh` }),
    },
  }
}
