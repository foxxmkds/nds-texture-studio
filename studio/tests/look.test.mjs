import test from 'node:test'
import assert from 'node:assert/strict'
import { applyLook, isPlain, starts, tint } from '../src/look.ts'

const wrap = (x, y = x) => ({ x, y })
const solid = (r, g, b, a = 255, width = 16, height = 16) => ({ width, height, data: Uint8Array.from({ length: width * height * 4 }, (_, i) => [r, g, b, a][i % 4]) })
function random(width, height, seed, alpha = () => 255) {
  let s = seed
  const next = () => (s = Math.imul(s ^ s >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0) >>> 24
  const data = new Uint8Array(width * height * 4)
  for (let i = 0; i < data.length; i += 4) data.set([next(), next(), next(), alpha(next())], i)
  return { width, height, data }
}
const shift = ({ width, height, data }, dx, dy) => {
  const out = new Uint8Array(data.length)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const from = 4 * (((y + dy) % height) * width + (x + dx) % width)
    out.set(data.subarray(from, from + 4), 4 * (y * width + x))
  }
  return { width, height, data: out }
}
const colour = ({ data }) => [0, 1, 2].map(c => { let sum = 0; for (let i = c; i < data.length; i += 4) sum += data[i]; return sum / (data.length / 4) })
const all = Object.values(starts)
const full = { wrap: wrap('repeat'), plants: true }

test('no filter and no detail hands back the same pixels', () => {
  const pixels = random(32, 16, 1)
  assert.equal(isPlain(starts.none), true)
  assert.equal(applyLook(pixels, starts.none, full), pixels)
  assert.equal(applyLook(pixels, { name: 'sunny', strength: 0, detail: 0 }, full), pixels)
  assert.equal(applyLook(pixels, { name: 'none', strength: 100, detail: 0 }, full), pixels)
})

test('a look leaves the input and the transparency alone and always gives the same bytes', () => {
  const pixels = random(64, 32, 2, v => (v < 90 ? 0 : v < 170 ? v : 255))
  const before = pixels.data.slice()
  for (const start of all) {
    const look = { ...start, detail: 100 }
    const made = applyLook(pixels, look, full)
    assert.deepEqual(pixels.data, before)
    assert.notDeepEqual(made.data, before)
    for (let i = 3; i < before.length; i += 4) assert.equal(made.data[i], before[i])
    assert.deepEqual(applyLook(pixels, look, full).data, made.data)
  }
})

test('strength blends between the upscaled colours and the look', () => {
  const grass = solid(8, 120, 24)
  const [none, half, whole] = [0, 50, 100].map(strength => colour(applyLook(grass, { name: 'sunny', strength, detail: 0 }, full)))
  half.forEach((v, c) => assert.ok(Math.abs(v - (none[c] + whole[c]) / 2) <= 1))
})

test('Sunny turns grass yellow green, but not the tunnel, and not karts', () => {
  const grass = solid(8, 120, 24), tunnel = solid(0, 130, 80)
  const [r, g, b] = colour(tint(grass, starts.sunny, true))
  assert.ok(g > 160 && r > g * 0.45 && b < g * 0.3, `${r} ${g} ${b}`)
  const inside = colour(tint(tunnel, starts.sunny, true))
  assert.ok(inside[0] < 10 && inside[1] > 130, `${inside}`)
  const kart = colour(tint(grass, starts.sunny, false))
  assert.ok(kart[0] < 20 && kart[1] > 120, `${kart}`)
})

test('each look goes its own way', () => {
  const grey = solid(128, 128, 128)
  const sunny = colour(tint(grey, starts.sunny, true)), evening = colour(tint(grey, starts.evening, true))
  assert.ok(sunny[0] > 140 && sunny[0] > sunny[2], 'Sunny is lighter and warmer')
  assert.ok(evening[1] < 118 && evening[0] > evening[1], 'Evening is darker and warmer')
  const red = solid(180, 80, 80), spread = ([r, g]) => r - g
  assert.ok(spread(colour(tint(red, starts.vivid, true))) > 120, 'Vivid has stronger colours')
})

/** Takes the grain away: what is left must move with the texture. */
const withoutGrain = (pixels, look, around) => applyLook(pixels, look, { ...around, grain: false })

test('a repeating texture has no seam: moved first or filtered first makes no difference', () => {
  for (const [w, h] of [[64, 32], [8, 128], [4, 4]]) for (const alpha of [() => 255, v => (v < 120 ? 0 : 255), v => v]) for (const start of all) {
    const pixels = random(w, h, w + h, alpha), look = { ...start, detail: 100 }
    const [dx, dy] = [w - 3, h - 1]
    assert.deepEqual(withoutGrain(shift(pixels, dx, dy), look, full).data, shift(withoutGrain(pixels, look, full), dx, dy).data)
  }
})

test('mirrored and clamped textures are continued as the game does', () => {
  const pixels = random(16, 8, 5), look = { name: 'none', strength: 100, detail: 100 }
  const wide = (mode, at) => {
    const width = 48, data = new Uint8Array(width * 8 * 4)
    for (let y = 0; y < 8; y++) for (let x = 0; x < width; x++) data.set(pixels.data.subarray(4 * (y * 16 + at(x - 16)), 4 * (y * 16 + at(x - 16)) + 4), 4 * (y * width + x))
    const big = withoutGrain({ width, height: 8, data }, look, { wrap: wrap(mode, 'repeat'), plants: true })
    return Uint8Array.from({ length: 16 * 8 * 4 }, (_, i) => big.data[4 * width * (i / 64 | 0) + 64 + i % 64])
  }
  for (const [mode, at] of [['mirror', x => (x < 0 ? -1 - x : x > 15 ? 31 - x : x)], ['clamp', x => Math.max(0, Math.min(15, x))]]) {
    const wanted = wide(mode, at), made = withoutGrain(pixels, look, { wrap: wrap(mode, 'repeat'), plants: true }).data
    // The two outer thirds are themselves continued differently beyond 16 pixels, which only the widest blur can reach.
    const off = made.reduce((most, v, i) => Math.max(most, Math.abs(v - wanted[i])), 0)
    assert.ok(off <= 1, `${mode} differs by ${off}`)
  }
})

test('grain depends on the size alone and repeats with the texture', () => {
  const look = { name: 'none', strength: 100, detail: 100 }
  const a = applyLook(solid(128, 128, 128, 255, 64, 64), look, full).data
  const b = applyLook(solid(120, 120, 120, 255, 64, 64), look, full).data
  assert.ok(new Set(a.filter((_, i) => i % 4 === 0)).size > 8, 'there is grain')
  for (let i = 0; i < a.length; i += 4) assert.ok(Math.abs(a[i] - b[i] - 8) <= 1)
  const step = (x0, x1) => { let sum = 0; for (let y = 0; y < 64; y++) sum += Math.abs(a[4 * (y * 64 + x0)] - a[4 * (y * 64 + x1)]); return sum / 64 }
  const inner = Array.from({ length: 63 }, (_, x) => step(x, x + 1))
  assert.ok(step(63, 0) <= Math.max(...inner), 'the step across the edge is like any other')
})

test('skies get no grain', () => {
  const sky = applyLook(solid(40, 110, 220, 255, 64, 64), { name: 'none', strength: 100, detail: 100 }, full).data
  assert.equal(new Set(sky.filter((_, i) => i % 4 === 2)).size, 1)
  // Evening takes the blue out of a sky, but it is still one.
  for (const start of all) {
    const { data } = applyLook(solid(120, 170, 230, 255, 64, 64), { ...start, detail: 100 }, full)
    assert.equal(new Set(data.filter((_, i) => i % 4 === 2)).size, 1, start.name)
  }
})

test('invisible pixels do not influence visible ones', () => {
  const look = { name: 'sunny', strength: 100, detail: 100 }
  const a = random(32, 32, 9, v => (v < 128 ? 0 : 255)), b = { ...a, data: a.data.slice() }
  for (let i = 0; i < b.data.length; i += 4) if (!b.data[i + 3]) b.data.set([255, 0, 255], i)
  const [x, y] = [a, b].map(p => applyLook(p, look, full).data)
  for (let i = 0; i < x.length; i += 4) if (x[i + 3]) assert.deepEqual(x.subarray(i, i + 3), y.subarray(i, i + 3))
})

test('one colour, one pixel and nothing visible are no problem', () => {
  for (const pixels of [solid(0, 0, 0), solid(255, 255, 255), solid(9, 9, 9, 0), solid(3, 200, 7, 255, 1, 1), solid(3, 200, 7, 128, 256, 1)])
    for (const start of all) for (const mode of ['repeat', 'mirror', 'clamp']) {
      const { data } = applyLook(pixels, { ...start, detail: 100 }, { wrap: wrap(mode), plants: true })
      assert.equal(data.length, pixels.data.length)
      for (let i = 3; i < data.length; i += 4) assert.equal(data[i], pixels.data[3])
    }
})
