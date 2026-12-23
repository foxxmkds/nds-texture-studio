import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { models, upscale } from '../src/scale.ts'

const modes = ['clamp', 'mirror', 'repeat']
const pairs = modes.flatMap(x => modes.map(y => ({ x, y })))
let seed = 7
const random = n => ((seed = Math.imul(seed, 1103515245) + 12345 >>> 0) >>> 16) % n

// Index a texel the way the DS samples outside the texture.
function sample(i, n, mode) {
  if (mode === 'clamp') return Math.min(Math.max(i, 0), n - 1)
  while (i < 0) i += 2 * n
  i %= 2 * n
  return i < n ? i : mode === 'repeat' ? i - n : 2 * n - 1 - i
}

function image(width, height, alpha) {
  const data = Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? alpha(i >> 2) : random(256))
  return { width, height, data }
}
const alphas = { opaque: () => 255, cutout: () => random(3) ? 255 : 0, sparse: () => random(9) ? 0 : 255, soft: () => random(3) * 100 }

function shift({ width: w, height: h, data }, dx, dy) {
  const out = new Uint8Array(data.length)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
    out.set(data.subarray((y * w + x) * 4, (y * w + x + 1) * 4), ((y + dy) % h * w + (x + dx) % w) * 4)
  return { width: w, height: h, data: out }
}

const nearest = async (pixels, w, h) => {
  const out = new Float32Array(48 * w * h)
  for (let c = 0; c < 3; c++) for (let y = 0; y < 4 * h; y++) for (let x = 0; x < 4 * w; x++)
    out[(c * 4 * h + y) * 4 * w + x] = pixels[(c * h + (y >> 2)) * w + (x >> 2)]
  return out
}
// Looks four texels away in every direction and does not pad by itself, so too little padding shows.
const reach = 4
const blur = async (pixels, w, h) => {
  const mixed = new Float32Array(3 * w * h)
  for (let c = 0; c < 3; c++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0
    for (const [dx, dy, part] of [[0, 0, .4], [reach, 1, .25], [-reach, -2, .15], [2, reach, .1], [-1, -reach, .1]])
      if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h) sum += part * pixels[(c * h + y + dy) * w + x + dx]
    mixed[(c * h + y) * w + x] = sum
  }
  return nearest(mixed, w, h)
}

const largest = (a, b, channel) => a.data.reduce((most, v, i) => (i % 4 === 3) === (channel === 'alpha') ? Math.max(most, Math.abs(v - b.data[i])) : most, 0)

test('both models are the ones voted for, with their padding', () => {
  assert.deepEqual(Object.values(models).map(m => [m.file, m.padding]), [['realesr-general-x4v3.onnx', 34], ['realesr-animevideov3.onnx', 18]])
  for (const { file, sha256 } of Object.values(models))
    assert.equal(createHash('sha256').update(readFileSync(new URL(`../public/models/${file}`, import.meta.url))).digest('hex'), sha256)
})

test('colours are padded the way the game samples, also past the texture size', async () => {
  const source = image(3, 2, () => 255), padding = 9
  for (const wrap of pairs) {
    let calls = 0
    const big = await upscale({ source, wrap }, padding, async (pixels, w, h) => {
      calls++
      assert.deepEqual([w, h, pixels.length], [21, 20, 3 * 21 * 20])
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
        const i = (sample(y - padding, 2, wrap.y) * 3 + sample(x - padding, 3, wrap.x)) * 4 + c
        assert.equal(pixels[(c * h + y) * w + x], Math.fround(source.data[i] / 255))
      }
      return nearest(pixels, w, h)
    })
    assert.equal(calls, 1)
    assert.deepEqual([big.width, big.height], [12, 8])
    for (let i = 0; i < big.data.length; i++)
      assert.equal(big.data[i], source.data[((i >> 2) / 12 >> 2) * 12 + ((i >> 2) % 12 >> 2) * 4 + i % 4])
  }
})

test('transparent texels take the colour of the nearest visible one', async () => {
  for (const wrap of pairs) for (const [w, h, kind] of [[8, 8, 'cutout'], [8, 16, 'sparse'], [16, 8, 'sparse'], [7, 5, 'sparse'], [1, 6, 'cutout'], [6, 1, 'cutout'], [8, 8, 'soft']]) {
    const source = image(w, h, alphas[kind]), before = source.data.slice()
    source.data[random(w * h) * 4 + 3] = before[3] = source.data[3] = 255
    const kept = source.data.slice(), big = await upscale({ source, wrap }, 0, nearest)
    assert.deepEqual(source.data, kept)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let best = [Infinity]
      const fx = wrap.x === 'repeat' ? w : 0, fy = wrap.y === 'repeat' ? h : 0
      // Offsets run left to right, then top to bottom: the first of equals wins.
      for (let sx = -fx; sx < w + fx; sx++) for (let sy = -fy; sy < h + fy; sy++) {
        const i = ((sy + h) % h * w + (sx + w) % w) * 4, d = (sx - x) ** 2 + (sy - y) ** 2
        if (source.data[i + 3] && d < best[0]) best = [d, i]
      }
      const o = (y * 4 * 4 * w + x * 4) * 4
      assert.deepEqual([...big.data.subarray(o, o + 3)], [...source.data.subarray(best[1], best[1] + 3)], `${w}x${h} ${wrap.x}/${wrap.y} at ${x},${y}`)
    }
  }
})

test('the nearest visible texel can be half a repeating texture away', async () => {
  for (const line of ['column', 'row']) {
    const on = i => (line === 'column' ? i % 8 : i >> 3) === 4
    const source = image(8, 8, i => on(i) ? 255 : 0)
    for (let i = 0; i < 64; i++) source.data.set(on(i) ? [200, 100, 50] : [0, 0, 0], i * 4)
    const big = await upscale({ source, wrap: { x: 'repeat', y: 'repeat' } }, 0, nearest)
    for (let i = 0; i < big.data.length; i += 4) assert.deepEqual([...big.data.subarray(i, i + 3)], [200, 100, 50])
  }
})

test('a repeating texture has no seam: shifting before or after scaling is the same', async () => {
  let controls = 0
  for (const wrap of pairs) for (const kind in alphas) {
    const dx = wrap.x === 'repeat' ? 5 : 0, dy = wrap.y === 'repeat' ? 3 : 0
    if (!dx && !dy) continue
    const source = image(16, 8, alphas[kind]), moved = shift(source, dx, dy)
    const after = shift(await upscale({ source, wrap }, reach, blur), 4 * dx, 4 * dy)
    const first = await upscale({ source: moved, wrap }, reach, blur)
    assert.ok(largest(first, after, 'colour') <= 1, `${kind} ${wrap.x}/${wrap.y}`)
    assert.equal(largest(first, after, 'alpha'), 0, `${kind} ${wrap.x}/${wrap.y}`)
    // The same check must notice an axis that is wrongly clamped.
    const clamp = { x: 'clamp', y: 'clamp' }
    const wrong = shift(await upscale({ source, wrap: clamp }, reach, blur), 4 * dx, 4 * dy)
    const other = await upscale({ source: moved, wrap: clamp }, reach, blur)
    assert.ok(largest(other, wrong, 'colour') > 1)
    // A mask can look the same by chance, so alpha is counted instead.
    if (kind !== 'opaque' && largest(other, wrong, 'alpha')) controls++
  }
  assert.ok(controls > 10, `${controls} of 15`)
})

test('cutouts match the MMPX reference and stay hard', async () => {
  const masks = JSON.parse(fs.readFileSync(new URL('mmpx-masks.json', import.meta.url)))
  assert.equal(masks.length, 46)
  for (const { w, h, x, y, alpha, scaled } of masks) {
    const source = image(w, h, i => alpha[i] * 255)
    const big = await upscale({ source, wrap: { x, y } }, 0, nearest)
    let got = ''
    for (let i = 3; i < big.data.length; i += 4) { assert.ok(big.data[i] === 0 || big.data[i] === 255); got += big.data[i] ? 1 : 0 }
    assert.equal(got, scaled, `${w}x${h} ${x}/${y}`)
  }
})

test('soft transparency is bilinear at texel centres, one value stays that value', async () => {
  // Two levels are still soft unless they are 0 and 255.
  for (const wrap of pairs) for (const level of [() => random(256), () => random(2) * 128, () => random(2) * 254, () => 254 + random(2)]) {
    const source = image(5, 3, level), big = await upscale({ source, wrap }, 0, nearest)
    for (let y = 0; y < 12; y++) for (let x = 0; x < 20; x++) {
      const fx = (x + .5) / 4 - .5, fy = (y + .5) / 4 - .5, x0 = Math.floor(fx), y0 = Math.floor(fy)
      let sum = 0
      for (const i of [x0, x0 + 1]) for (const j of [y0, y0 + 1])
        sum += (1 - Math.abs(fx - i)) * (1 - Math.abs(fy - j)) * source.data[(sample(j, 3, wrap.y) * 5 + sample(i, 5, wrap.x)) * 4 + 3]
      assert.equal(big.data[(y * 20 + x) * 4 + 3], Math.floor(sum + .5))
    }
  }
  for (const wrap of pairs) {
    for (const value of [1, 128, 255]) {
      const even = await upscale({ source: image(4, 4, () => value), wrap }, 0, nearest)
      assert.ok(even.data.every((v, i) => i % 4 !== 3 || v === value))
    }
  }
})

test('an invisible texture is not sent through the model', async () => {
  const big = await upscale({ source: image(8, 16, () => 0), wrap: pairs[0] }, 18, () => assert.fail('called'))
  assert.deepEqual(big, { width: 32, height: 64, data: new Uint8Array(8192) })
})

test('model output is clamped, and refused when it is broken', async () => {
  const source = image(2, 2, () => 255), wrap = pairs[0], size = 3 * 16 * 16
  const values = await upscale({ source, wrap }, 1, async () => Float32Array.from({ length: size }, (_, i) => [-3, 2, .5][Math.floor(i / 256)]))
  assert.deepEqual([...values.data.subarray(0, 4)], [0, 255, 128, 255])
  for (const n of [size - 1, size + 1, 0]) await assert.rejects(upscale({ source, wrap }, 1, async () => new Float32Array(n)), /floats/)
  for (const v of [NaN, Infinity, -Infinity]) await assert.rejects(upscale({ source, wrap }, 1, async () => new Float32Array(size).fill(v)), /non-finite/)
  const last = new Float32Array(size)
  last[size - 1] = NaN
  await assert.rejects(upscale({ source, wrap }, 1, async () => last), /non-finite/)
  await assert.rejects(upscale({ source, wrap }, 1, async () => { throw Error('out of memory') }), /out of memory/)
})

test('a large, nearly empty texture is prepared quickly', async () => {
  for (const wrap of [pairs[0], pairs[8]]) {
    const source = { width: 1024, height: 1024, data: new Uint8Array(4 * 1024 ** 2) }, start = performance.now()
    source.data.set([200, 100, 50, 255], (1024 * 300 + 40) * 4)
    const colour = [200, 100, 50].map(v => Math.fround(v / 255))
    let prepared
    await upscale({ source, wrap }, 0, async (pixels, w, h) => {
      prepared = performance.now() - start
      for (let c = 0; c < 3; c++) for (const i of [0, 1023, 524800, 1048575]) assert.equal(pixels[c * w * h + i], colour[c])
      return new Float32Array(48 * w * h)
    })
    assert.ok(prepared < 5000, `${prepared} ms`)
  }
})
