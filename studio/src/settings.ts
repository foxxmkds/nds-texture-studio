export type Setting = {
  id: string
  name: string
  choices: [value: string, label: string][]
  start: string
  /** One choice can come with a colour field. Its value is stored under the id with "Colour" added. */
  colour?: { choice: string; label: string; start: string }
}
export type Values = Record<string, string>

/** Everything in the Settings window. Each one sets `data-<id>` on the page, for style.css and app.ts to use. */
export const settings: Setting[] = [
  { id: 'colours', name: 'Colours', choices: [['asphalt', 'Asphalt'], ['green', 'Green'], ['blue', 'Blue']], start: 'asphalt' },
  {
    id: 'backdrop',
    name: 'Behind the textures',
    choices: [['match', 'Match the colours'], ['dark', 'Dark'], ['light', 'Light'], ['own', 'Own colour']],
    start: 'match',
    colour: { choice: 'own', label: 'Your colour', start: '#6d5a80' },
  },
  { id: 'size', name: 'Texture size in the grid', choices: [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']], start: 'medium' },
  { id: 'preview', name: 'Size of the comparison', choices: [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']], start: 'medium' },
  { id: 'side', name: 'Width of the right side', choices: [['narrow', 'Narrow'], ['medium', 'Medium'], ['wide', 'Wide']], start: 'medium' },
]

export const storageKey = 'nds-texture-studio'

/** The stored choices. Whatever is missing or makes no sense is as it starts. */
export function readValues(text: string | null | undefined): Values {
  let stored: Record<string, unknown> = {}
  try {
    const { values } = JSON.parse(text ?? '')
    if (values && typeof values === 'object') stored = values
  } catch { /* Nothing was stored, or something else. */ }
  const values: Values = {}
  for (const { id, choices, start, colour } of settings) {
    values[id] = choices.find(([value]) => value === stored[id])?.[0] ?? start
    if (!colour) continue
    const own = stored[`${id}Colour`]
    values[`${id}Colour`] = typeof own === 'string' && /^#[0-9a-f]{6}$/.test(own) ? own : colour.start
  }
  return values
}

const channels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))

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
  const towards = channels(ink)
  const checker = channels(colour).map((v, i) => Math.round(v + (towards[i] - v) * 0.1).toString(16).padStart(2, '0'))
  return { '--tarmac': colour, '--stage': colour, '--checker': `#${checker.join('')}`, '--tarmac-ink': ink, '--selection': ink }
}

/** What the choices set on the page itself. public/early.js puts the same there before anything is drawn. */
export function pageFor(values: Values): { data: Values; style: Record<string, string> } {
  return {
    data: Object.fromEntries(settings.map(({ id }) => [id, values[id]])),
    style: values.backdrop === 'own' ? backdrop(values.backdropColour) : {},
  }
}
