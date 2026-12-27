import type { Pixels } from './pack.ts'
import { at } from './scale.ts'
import type { Wrap } from './textures.ts'

export type BaseLook = 'none' | 'sunny' | 'vivid' | 'evening'
/** A look the visitor made: changes on top of one of the others. src/filters.ts has the range of each value. */
export type Filter = {
  id: string
  name: string
  base: BaseLook
  baseStrength: number
  brightness: number
  contrast: number
  colour: number
  warmth: number
  /** In degrees. */
  hue: number
  /** How much of `tintColour` is in it. */
  tint: number
  tintColour: string
  /** Where the two sliders of a look stand when the filter is picked. */
  strength: number
  detail: number
}
/** `strength` and `detail` go from 0 to 100. The `name` of an own filter is its id. */
export type Look = { name: string; strength: number; detail: number; filter?: Filter }

const lookNames: Record<BaseLook, string> = { none: 'No filter', sunny: 'Sunny', vivid: 'Vivid', evening: 'Evening' }
/** Where the sliders stand when a look is picked. */
export const starts: Record<BaseLook, Look> = {
  none: { name: 'none', strength: 100, detail: 0 },
  sunny: { name: 'sunny', strength: 100, detail: 100 },
  vivid: { name: 'vivid', strength: 100, detail: 0 },
  evening: { name: 'evening', strength: 100, detail: 0 },
}

export const lookTitle = ({ name, filter }: Look) => filter?.name ?? lookNames[name as BaseLook]
/** How a look begins when it is picked. */
export const startOf = (filter: Filter): Look => ({ name: filter.id, strength: filter.strength, detail: filter.detail, filter })
export const hasTint = ({ name, strength }: Look) => name !== 'none' && strength > 0
export const isPlain = (look: Look) => !hasTint(look) && look.detail <= 0
/** Both give the same picture. */
export const sameLook = (a: Look, b: Look) =>
  a.detail === b.detail && (hasTint(a) ? identical(a, b) : !hasTint(b))
/** Also the sliders stand in the same place. */
export const identical = (a: Look, b: Look) =>
  a.name === b.name && a.strength === b.strength && a.detail === b.detail && a.filter === b.filter

const limit = (v: number, low: number, high: number) => (v < low ? low : v > high ? high : v)

/** Grass and leaves: green with little blue in it. From 0 to 1. */
function plant(r: number, g: number, b: number): number {
  const most = Math.max(r, g, b)
  if (g <= r * 1.02 || g <= b * 1.75) return 0
  const lead = limit((g - Math.max(r * 1.02, b * 1.75)) / Math.max(most, 0.05) * 3.2, 0, 1)
  return lead * limit((most - Math.min(r, g, b)) / Math.max(most, 0.001) * 2, 0, 1)
}

/** The changes of an own filter, for one pixel after the other. Black stays black, and a tint leaves white alone. */
function adjuster({ brightness, contrast, colour, warmth, hue, tint: tinted, tintColour }: Filter): (rgb: number[]) => void {
  const cos = Math.cos(hue * Math.PI / 180), sin = Math.sin(hue * Math.PI / 180)
  // Turns the colours around grey and keeps their light, as hue-rotate() in CSS does.
  const turn = [
    [0.299 + cos * 0.701 - sin * 0.299, 0.587 - cos * 0.587 - sin * 0.587, 0.114 - cos * 0.114 + sin * 0.886],
    [0.299 - cos * 0.299 + sin * 0.2884, 0.587 + cos * 0.413 + sin * 0.185, 0.114 - cos * 0.114 - sin * 0.4734],
    [0.299 - cos * 0.299 - sin * 0.701, 0.587 - cos * 0.587 + sin * 0.587, 0.114 + cos * 0.886 + sin * 0.114],
  ]
  const rich = 1 + colour / 100
  const warm = [1 + warmth * 0.0025, 1 + warmth * 0.0004, 1 - warmth * 0.0025]
  const power = 2 ** (-brightness / 100)
  const steep = 1 + contrast * (contrast > 0 ? 0.01 : 0.008)
  const ink = [1, 3, 5].map(i => parseInt(tintColour.slice(i, i + 2), 16) / 255)
  return rgb => {
    const [r, g, b] = rgb
    if (hue) for (let c = 0; c < 3; c++) rgb[c] = turn[c][0] * r + turn[c][1] * g + turn[c][2] * b
    const grey = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]
    for (let c = 0; c < 3; c++) {
      let v = limit((grey + (rgb[c] - grey) * rich) * warm[c], 0, 1)
      if (brightness) v **= power
      rgb[c] = limit(0.5 + (v - 0.5) * steep, 0, 1)
    }
    if (!tinted) return
    const light = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]
    for (let c = 0; c < 3; c++) {
      const full = light < 0.5 ? 2 * light * ink[c] : 1 - 2 * (1 - light) * (1 - ink[c])
      rgb[c] += (full - rgb[c]) * tinted / 100
    }
  }
}

/** Changes the colours only, each pixel for itself. `plants` lets Sunny recolour grass and leaves. */
export function tint(pixels: Pixels, look: Look, plants: boolean): Pixels {
  if (!hasTint(look)) return pixels
  const { width, height, data } = pixels
  const name = look.filter?.base ?? look.name
  const part = (look.filter?.baseStrength ?? 100) / 100
  const adjust = look.filter && adjuster(look.filter)
  const rgb = [0, 0, 0]
  const amount = look.strength / 100
  const out = new Uint8Array(data.length)
  const lift = Float64Array.from({ length: 256 }, (_, v) => (v / 255) ** 0.86)
  const strong = (v: number) => v + (v - 0.5) * 0.12 * (1 - Math.abs(2 * limit(v, 0, 1) - 1)) + 0.02
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255
    const light = 0.299 * r + 0.587 * g + 0.114 * b
    let nr = r, ng = g, nb = b
    if (name === 'sunny') {
      nr = lift[data[i]] * 1.105
      ng = lift[data[i + 1]] * 1.063
      nb = lift[data[i + 2]] * 1.001
      const p = plants ? plant(r, g, b) * 0.8 : 0
      if (p > 0) {
        const turf = light ** 0.6
        nr += (Math.min(1, turf * 0.83) - nr) * p
        ng += (Math.min(1, turf * 1.4) - ng) * p
        nb += (turf * 0.34 - nb) * p
      }
    } else if (name === 'vivid') {
      nr = strong(light + (r - light) * 1.35)
      ng = strong(light + (g - light) * 1.35)
      nb = strong(light + (b - light) * 1.35)
    } else if (name === 'evening') {
      nr = r * 0.9328 + 0.055 * (1 - light) + 0.1 * light
      ng = g * 0.704 + 0.01925 * (1 - light) + 0.05 * light
      nb = b * 0.6864 + 0.055 * (1 - light) - 0.03 * light
    }
    if (adjust) {
      rgb[0] = r + (limit(nr, 0, 1) - r) * part
      rgb[1] = g + (limit(ng, 0, 1) - g) * part
      rgb[2] = b + (limit(nb, 0, 1) - b) * part
      adjust(rgb)
      ;[nr, ng, nb] = rgb
    }
    out[i] = Math.round(255 * (r + (limit(nr, 0, 1) - r) * amount))
    out[i + 1] = Math.round(255 * (g + (limit(ng, 0, 1) - g) * amount))
    out[i + 2] = Math.round(255 * (b + (limit(nb, 0, 1) - b) * amount))
    out[i + 3] = data[i + 3]
  }
  return { width, height, data: out }
}

/**
 * Replaces each value by a weighted sum of its neighbours and returns the sum of the weights. `size` must be odd.
 * Whole numbers stay whole and exact, so a repeating texture gives the same result wherever it starts.
 */
function blur(values: Float64Array, width: number, height: number, wrap: { x: Wrap; y: Wrap }, size: number, times: number): number {
  const reach = times * (size - 1) / 2
  const along = (n: number, lines: number, step: number, next: number, mode: Wrap) => {
    const from = Int32Array.from({ length: n + 2 * reach }, (_, i) => at(i - reach, n, mode) * step)
    const line = new Float64Array(from.length)
    for (let l = 0, start = 0; l < lines; l++, start += next) {
      for (let i = 0; i < line.length; i++) line[i] = values[start + from[i]]
      let count = line.length
      for (let t = 0; t < times; t++) {
        count -= size - 1
        let sum = 0
        for (let i = 0; i < size - 1; i++) sum += line[i]
        for (let i = 0; i < count; i++) {
          sum += line[i + size - 1]
          const first = line[i]
          line[i] = sum
          sum -= first
        }
      }
      for (let i = 0; i < n; i++) values[start + i * step] = line[i]
    }
  }
  along(width, height, 1, width, wrap.x)
  along(height, width, width, 1, wrap.y)
  return size ** (2 * times)
}

let lastGrain: { width: number; height: number; grain: Float32Array } | undefined

/** Fine and coarser noise. It depends on the size alone, so it stands still in an animation. */
function grainFor(width: number, height: number): Float32Array {
  if (lastGrain?.width === width && lastGrain.height === height) return lastGrain.grain
  const n = width * height
  const grain = new Float32Array(n)
  const repeat = { x: 'repeat', y: 'repeat' } as const
  for (const [salt, size, times, height01] of [[0x1f1f1f1f, 3, 1, 0.022], [0x30ef15b5, 5, 2, 0.018]]) {
    const noise = new Float64Array(n)
    let mean = 0
    for (let i = 0; i < n; i++) {
      let v = Math.imul(i + 1, 0x9e3779b1) ^ salt
      v = Math.imul(v ^ v >>> 16, 0x7feb352d)
      v = Math.imul(v ^ v >>> 15, 0x846ca68b)
      noise[i] = (v ^ v >>> 16) >>> 16
    }
    blur(noise, width, height, repeat, size, times)
    for (let i = 0; i < n; i++) mean += noise[i] / n
    let spread = 0
    for (let i = 0; i < n; i++) spread += (noise[i] - mean) ** 2 / n
    const scale = spread > 0 ? height01 / Math.sqrt(spread) : 0
    for (let i = 0; i < n; i++) grain[i] += (noise[i] - mean) * scale
  }
  lastGrain = { width, height, grain }
  return grain
}

/** How much a texture looks like sky or water, from 0 to 1: half of its visible pixels are at least this blue. */
function blueness({ data }: Pixels): number {
  const counts = new Uint32Array(511)
  let visible = 0
  for (let i = 0; i < data.length; i += 4) if (data[i + 3]) {
    counts[data[i + 2] - data[i] + 255]++
    visible++
  }
  let middle = 0
  for (let below = counts[0]; middle < 510 && below * 2 < visible; below += counts[++middle]);
  return limit((middle - 255) / 255 * 4, 0, 1)
}

/** Sharpens edges and larger shapes, and adds grain. `blue` is the blueness of the texture before its colours changed. */
function addDetail(pixels: Pixels, amount: number, blue: number, wrap: { x: Wrap; y: Wrap }, withGrain: boolean): Pixels {
  const { width, height, data } = pixels
  const n = width * height
  const light = new Float64Array(n) // In 255000ths.
  let opaque = true
  for (let i = 0; i < n; i++) {
    light[i] = 299 * data[4 * i] + 587 * data[4 * i + 1] + 114 * data[4 * i + 2]
    if (!data[4 * i + 3]) opaque = false
  }
  const change = new Float32Array(n)
  for (const [size, times, weight] of [[3, 2, 0.9], [13, 3, 0.45]]) {
    const near = light.slice()
    const seen = opaque ? undefined : new Float64Array(n)
    if (seen) for (let i = 0; i < n; i++) {
      if (data[4 * i + 3]) seen[i] = 1
      else near[i] = 0
    }
    const total = blur(near, width, height, wrap, size, times)
    if (seen) blur(seen, width, height, wrap, size, times)
    const by = weight * (1 - blue / 2) / 255000
    for (let i = 0; i < n; i++) if (data[4 * i + 3]) change[i] += (light[i] - near[i] / (seen ? seen[i] : total)) * by
  }
  const grain = withGrain && blue < 1 ? grainFor(width, height) : undefined
  const out = data.slice()
  for (let i = 0; i < n; i++) {
    if (!data[4 * i + 3]) continue
    const l = light[i] / 255000
    // Little grain where it would only make black or white dirty.
    const add = change[i] + (grain ? grain[i] * (1 - blue) * limit(l * 2.2, 0.25, 1) * limit((1 - l) * 4, 0, 1) : 0)
    for (let c = 4 * i; c < 4 * i + 3; c++) out[c] = limit(Math.round(data[c] + 255 * add * amount), 0, 255)
  }
  return { width, height, data: out }
}

/** `grain` is only left out by tests. */
export type Around = { wrap: { x: Wrap; y: Wrap }; plants: boolean; grain?: boolean }

/** Gives upscaled pixels a look. The transparency stays as it is. */
export function applyLook(pixels: Pixels, look: Look, { wrap, plants, grain = true }: Around): Pixels {
  const tinted = tint(pixels, look, plants)
  return look.detail > 0 ? addDetail(tinted, look.detail / 100, blueness(pixels), wrap, grain) : tinted
}
