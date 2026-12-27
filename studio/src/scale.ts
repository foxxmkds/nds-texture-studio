import type { Pixels } from './pack.ts'
import type { Wrap } from './textures.ts'

export const models = {
  quality: { file: 'realesr-general-x4v3.onnx', padding: 34, sha256: '34b158aa5a2bfc9bc69e448105d71c29654d9827b1c9189c30f7072c2d92ff2c' },
  fast: { file: 'realesr-animevideov3.onnx', padding: 18, sha256: '10ae038fcbfbb4fd1e45e7f041db87954ca67b3933214e4fd30bfbaaa771ac29' },
} as const

// Takes planar RGB (3 x height x width, 0 to 1) and returns planar RGB at four times the size.
export type Run = (pixels: Float32Array, width: number, height: number) => Promise<Float32Array>

const wraps = new Set<string>(['clamp', 'mirror', 'repeat'])
const mmpxCorners = [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const
const mmpxDirs = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const
const mmpxSlopes = [[0, 1], [0, -1], [-1, 0], [1, 0]] as const
const slot = (i: number, j: number) => (j > 0 ? 2 : 0) + (i > 0 ? 1 : 0)

/** The place of pixel `i` in a row of `n` that goes on past its ends as the game tiles it. */
export function at(i: number, n: number, mode: Wrap): number {
  if (mode === 'repeat') return ((i % n) + n) % n
  if (mode === 'clamp') return i < 0 ? 0 : i >= n ? n - 1 : i
  const p = 2 * n
  const m = ((i % p) + p) % p
  return m < n ? m : p - 1 - m
}

// Nearest visible texel per texel; ties go to leftmost offset, then topmost.
function fill(rgba: Uint8Array, w: number, h: number, mx: Wrap, my: Wrap): Uint32Array {
  const n = w * h
  const empty = w * w + h * h + 1
  const nearY = new Int32Array(n)
  const nearDy2 = new Uint32Array(n)
  const colUp = new Int32Array(h)
  const hasVis = new Uint8Array(w)
  let firstCol = -1
  let lastCol = -1

  for (let x = 0; x < w; x++) {
    let firstY = -1
    let lastY = -1
    for (let y = 0; y < h; y++) {
      if (rgba[(y * w + x) * 4 + 3]) {
        if (firstY === -1) firstY = y
        lastY = y
      }
    }
    if (firstY === -1) {
      for (let y = 0; y < h; y++) nearDy2[y * w + x] = empty
      continue
    }
    hasVis[x] = 1
    if (firstCol === -1) firstCol = x
    lastCol = x

    let above = my === 'repeat' ? lastY : -1
    for (let y = 0; y < h; y++) {
      const idx = y * w + x
      if (rgba[idx * 4 + 3]) above = y
      if (above === -1) {
        colUp[y] = h + 1
      } else {
        nearY[idx] = above
        colUp[y] = y >= above ? y - above : y - above + h
      }
    }

    let below = my === 'repeat' ? firstY : -1
    for (let y = h - 1; y >= 0; y--) {
      const idx = y * w + x
      if (rgba[idx * 4 + 3]) below = y
      let dist = colUp[y]
      if (below !== -1) {
        const dn = below >= y ? below - y : below - y + h
        if (dn < dist) {
          dist = dn
          nearY[idx] = below
        }
      }
      nearDy2[idx] = dist * dist
    }
  }

  const prevCol = new Int32Array(w)
  const nextCol = new Int32Array(w)
  let p = mx === 'repeat' ? lastCol : -1
  for (let x = 0; x < w; x++) {
    prevCol[x] = p
    if (hasVis[x]) p = x
  }
  let q = mx === 'repeat' ? firstCol : -1
  for (let x = w - 1; x >= 0; x--) {
    nextCol[x] = q
    if (hasVis[x]) q = x
  }

  const from = new Uint32Array(n)
  const repeatX = mx === 'repeat'
  const halfL = w >> 1
  const halfR = (w - 1) >> 1

  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 0; x < w; x++) {
      const idx = row + x
      if (rgba[idx * 4 + 3]) {
        from[idx] = idx
        continue
      }
      let best = nearDy2[idx]
      let bestX = x

      // Left offsets are more negative than 0 and any earlier left offset, so ties win.
      const leftLimit = repeatX ? halfL : x
      let prev = x
      let k = 0
      while (true) {
        const cx = prevCol[prev]
        if (cx === -1) break
        k += cx < prev ? prev - cx : prev - cx + w
        if (k > leftLimit) break
        const k2 = k * k
        if (k2 > best) break
        const d = k2 + nearDy2[row + cx]
        if (d <= best) {
          best = d
          bestX = cx
        }
        prev = cx
      }

      // Right offsets are more positive than 0, every left offset and earlier right offsets, so ties lose.
      const rightLimit = repeatX ? halfR : w - 1 - x
      prev = x
      k = 0
      while (true) {
        const cx = nextCol[prev]
        if (cx === -1) break
        k += cx > prev ? cx - prev : cx - prev + w
        if (k > rightLimit) break
        const k2 = k * k
        if (k2 >= best) break
        const d = k2 + nearDy2[row + cx]
        if (d < best) {
          best = d
          bestX = cx
        }
        prev = cx
      }

      from[idx] = nearY[row + bestX] * w + bestX
    }
  }
  return from
}

function smooth(a: Uint8Array, w: number, h: number, mx: Wrap, my: Wrap): Uint8Array {
  const out = new Uint8Array(16 * w * h)
  const weight = [3, 1, 1, 3]
  for (let y = 0; y < 4 * h; y++) {
    const sy = y >> 2
    const v = weight[y & 3]
    const ny = at(sy + ((y & 3) < 2 ? -1 : 1), h, my)
    const r0 = sy * w
    const r1 = ny * w
    const outRow = y * 4 * w
    for (let x = 0; x < 4 * w; x++) {
      const sx = x >> 2
      const u = weight[x & 3]
      const nx = at(sx + ((x & 3) < 2 ? -1 : 1), w, mx)
      const top = a[r0 + sx] * (8 - u) + a[r0 + nx] * u
      const low = a[r1 + sx] * (8 - u) + a[r1 + nx] * u
      out[outRow + x] = (top * (8 - v) + low * v + 32) >> 6
    }
  }
  return out
}

// MMPX for a binary mask; p has 3 extra texels per side, output has none.
function mmpx(p: Uint8Array, W: number, H: number): Uint8Array {
  const w = W - 6
  const h = H - 6
  const out = new Uint8Array(4 * w * h)
  const q = new Uint8Array(4)
  let base = 0
  const P = (dx: number, dy: number) => p[base + dy * W + dx]

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      base = (y + 3) * W + x + 3
      const c = p[base]
      const o = 4 * y * w + 2 * x
      // When all four cardinal neighbours match c, every corner, intersection, tip and slope rule is false.
      if (p[base - W] === c && p[base + W] === c && p[base - 1] === c && p[base + 1] === c) {
        out[o] = c
        out[o + 1] = c
        out[o + 2 * w] = c
        out[o + 2 * w + 1] = c
        continue
      }
      for (let ci = 0; ci < 4; ci++) {
        const i = mmpxCorners[ci][0]
        const j = mmpxCorners[ci][1]
        const s = P(i, 0)
        const k = P(i, j)
        q[ci] =
          s === P(0, j) && s !== P(0, -j) && s !== P(-i, 0) &&
          (c <= s || c === k) &&
          (c === k || c === P(i, -j) || c === P(-i, j)) &&
          (c > s || k !== s || c !== P(2 * i, 0) || c !== P(0, 2 * j)) ? s : c
      }
      for (let di = 0; di < 4; di++) {
        const i = mmpxDirs[di][0]
        const j = mmpxDirs[di][1]
        const u = j < 0 ? -j : j
        const v = i < 0 ? -i : i
        const e = P(i, j)
        const plus = P(i + u, j + v)
        const minus = P(i - u, j - v)
        const back = P(-i, -j) === c && P(-2 * i, -2 * j) === c
        const cross =
          e !== c && back && plus === c && minus === c &&
          P(u, v) === e && P(-u, -v) === e && P(3 * i, 3 * j) !== e
        const tip =
          e > c && back && P(-i + u, -j + v) === c && P(-i - u, -j - v) === c &&
          plus !== c && minus !== c && P(u, v) !== c && P(-u, -v) !== c
        if (cross || tip) q[slot(i + u, j + v)] = q[slot(i - u, j - v)] = e
      }
      for (let si = 0; si < 4; si++) {
        const i = mmpxSlopes[si][0]
        const j = mmpxSlopes[si][1]
        const e = P(i, j)
        const u = j < 0 ? -j : j
        const v = i < 0 ? -i : i
        if (e === c || e === P(-i, -j) || e === P(-i - u, -j - v) || e === P(-i + u, -j + v)) continue
        for (let sign = 1; sign >= -1; sign -= 2) {
          const dx = sign * u
          const dy = sign * v
          if (
            e === P(i - dx, j - dy) && e === P(dx, dy) && e === P(2 * dx, 2 * dy) &&
            e !== P(-dx, -dy) && e !== P(2 * dx - i, 2 * dy - j)
          ) {
            q[slot(i - dx, j - dy)] = q[slot(i + dx, j + dy)]
          }
        }
      }
      out[o] = q[0]
      out[o + 1] = q[1]
      out[o + 2 * w] = q[2]
      out[o + 2 * w + 1] = q[3]
    }
  }
  return out
}

function alpha4x(rgba: Uint8Array, w: number, h: number, mx: Wrap, my: Wrap): Uint8Array {
  const n = w * h
  const a = new Uint8Array(n)
  let same = true
  let binary = true
  const first = rgba[3]
  for (let i = 0; i < n; i++) {
    const v = rgba[i * 4 + 3]
    a[i] = v
    if (v !== first) same = false
    if (v !== 0 && v !== 255) binary = false
  }
  if (same) return new Uint8Array(16 * n).fill(first)
  if (!binary) return smooth(a, w, h, mx, my)
  // Five native texels leave four doubled texels after pass 1; pass 2 consumes three, leaving a 2-texel border.
  const W = w + 10
  const H = h + 10
  const p = new Uint8Array(W * H)
  const xs = new Int32Array(W)
  for (let x = 0; x < W; x++) xs[x] = at(x - 5, w, mx)
  for (let y = 0; y < H; y++) {
    const row = at(y - 5, h, my) * w
    const dst = y * W
    for (let x = 0; x < W; x++) p[dst + x] = a[row + xs[x]]
  }
  const two = mmpx(p, W, H)
  const four = mmpx(two, 2 * (W - 6), 2 * (H - 6))
  const side = 4 * w + 4
  const out = new Uint8Array(16 * n)
  for (let y = 0; y < 4 * h; y++) {
    out.set(four.subarray((y + 2) * side + 2, (y + 2) * side + 2 + 4 * w), y * 4 * w)
  }
  return out
}

export async function upscale(
  texture: { source: Pixels; wrap: { x: Wrap; y: Wrap } },
  padding: number,
  run: Run,
): Promise<Pixels> {
  const { width: w, height: h, data } = texture.source
  const { x: mx, y: my } = texture.wrap
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || data.length !== w * h * 4)
    throw Error('Expected RGBA8 pixel data matching width and height.')
  if (!wraps.has(mx) || !wraps.has(my))
    throw Error('Expected clamp, mirror or repeat on each axis.')
  if (!Number.isInteger(padding) || padding < 0)
    throw Error('Padding must be a non-negative integer.')

  const n = w * h
  let visible = 0
  for (let i = 0; i < n; i++) if (data[i * 4 + 3]) visible++
  if (!visible) return { width: 4 * w, height: 4 * h, data: new Uint8Array(64 * n) }

  const from = visible < n ? fill(data, w, h, mx, my) : null
  const W = w + 2 * padding
  const H = h + 2 * padding
  const plane = W * H
  const input = new Float32Array(3 * plane)
  const xs = new Int32Array(W)
  for (let x = 0; x < W; x++) xs[x] = at(x - padding, w, mx)
  for (let y = 0, o = 0; y < H; y++) {
    const row = at(y - padding, h, my) * w
    for (let x = 0; x < W; x++, o++) {
      const idx = (from ? from[row + xs[x]] : row + xs[x]) * 4
      input[o] = data[idx] / 255
      input[o + plane] = data[idx + 1] / 255
      input[o + 2 * plane] = data[idx + 2] / 255
    }
  }

  const rgb = await run(input, W, H)
  const outPlane = 16 * plane
  if (!(rgb instanceof Float32Array) || rgb.length !== 3 * outPlane)
    throw Error(`Expected ${3 * outPlane} floats from model.`)
  for (let i = 0; i < rgb.length; i++) {
    if (!Number.isFinite(rgb[i])) throw Error('Model returned a non-finite colour value.')
  }

  const alpha = alpha4x(data, w, h, mx, my)
  const out = new Uint8Array(64 * n)
  const outW = 4 * W
  const crop = 4 * padding
  for (let y = 0, o = 0, a = 0; y < 4 * h; y++) {
    let i = (y + crop) * outW + crop
    for (let x = 0; x < 4 * w; x++, i++, o += 4) {
      for (let c = 0; c < 3; c++) {
        const v = rgb[i + c * outPlane]
        out[o + c] = Math.round((v < 0 ? 0 : v > 1 ? 1 : v) * 255)
      }
      out[o + 3] = alpha[a++]
    }
  }
  return { width: 4 * w, height: 4 * h, data: out }
}
