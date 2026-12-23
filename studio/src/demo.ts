import type { RomTexture } from './textures.ts'

type Color = readonly [number, number, number]

/** A stretch of track drawn here, so the page can show the upscaler before a game is loaded. */
export function demoTexture(): Omit<RomTexture, 'key'> {
  const width = 256, height = 128, horizon = 56
  const data = new Uint8Array(width * height * 4)
  const noise = (x: number, y: number) => {
    const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
    return n - Math.floor(n)
  }
  const dither = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
  const mix = (a: Color, b: Color, t: number): Color => [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * Math.min(1, Math.max(0, t))) as unknown as Color
  // Five bits per colour with a dither pattern, as on the console.
  const set = (x: number, y: number, color: Color) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return
    const d = (dither[(y & 3) * 4 + (x & 3)] / 16 - 0.5) * 6
    data.set([...color.map(v => Math.min(31, Math.max(0, Math.round((v + d) / 8.226))) * 255 / 31), 255], (y * width + x) * 4)
  }
  const oval = (cx: number, cy: number, rx: number, ry: number, paint: (dx: number, dy: number) => Color) => {
    for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
      const dx = (x - cx) / rx, dy = (y - cy) / ry
      if (dx * dx + dy * dy <= 1) set(x, y, paint(dx, dy))
    }
  }

  for (let y = 0; y < horizon + 4; y++) for (let x = 0; x < width; x++) set(x, y, mix([32, 104, 208], [176, 224, 248], y / horizon))
  for (const [x, y, s] of [[34, 17, 1], [118, 11, 0.7], [205, 22, 1.25], [160, 33, 0.5], [70, 36, 0.55]])
    for (const [dx, dy, r] of [[-11, 2, 6], [-3, -2, 8], [7, 0, 7], [15, 3, 4]])
      oval(x + dx * s, y + dy * s, r * s * 1.3, r * s * 0.8, (_, v) => mix([255, 255, 255], [184, 204, 232], (v + 0.2) * 0.9))
  for (let x = 0; x < width; x++) {
    const far = horizon - 9 - 5 * Math.sin(x / 23) - 3 * Math.sin(x / 9 + 1)
    const near = horizon - 3 - 4 * Math.sin(x / 17 + 2)
    for (let y = Math.floor(far); y < horizon + 4; y++) set(x, y, mix([104, 168, 152], [128, 192, 144], (y - far) / 14))
    for (let y = Math.floor(near); y < horizon + 4; y++) set(x, y, mix([56, 144, 72], [88, 176, 72], (y - near) / 9))
  }

  // The road, row by row. `depth` grows towards the horizon.
  for (let y = horizon; y < height; y++) {
    const near = (y - horizon + 1) / (height - horizon)
    const depth = 1 / near
    const middle = 138 + 46 * (1 - near) ** 2 - 14 * near
    const half = 5 + 88 * near
    const kerb = 1.5 + 11 * near
    const band = Math.floor(depth * 5.2 + 0.4) % 2
    for (let x = 0; x < width; x++) {
      const side = Math.abs(x - middle)
      const grain = noise(x, y)
      let color: Color
      if (side < half) {
        color = mix([112, 116, 128], [88, 92, 104], near + (grain - 0.5) * 0.7)
        if (side < 0.8 + 2.2 * near && Math.floor(depth * 3.1) % 2) color = [240, 240, 232]
      } else if (side < half + kerb) color = band ? [216, 40, 48] : [248, 248, 240]
      else color = mix(band ? [80, 176, 64] : [64, 152, 56], [40, 120, 48], grain > 0.82 ? 0.8 : grain * 0.25)
      set(x, y, color)
    }
  }

  const tree = (x: number, y: number, s: number) => {
    for (let dy = 0; dy < 9 * s; dy++) for (let dx = -s; dx <= s; dx++) set(Math.round(x + dx), Math.round(y - dy), dx < 0 ? [144, 96, 56] : [104, 64, 40])
    for (const [dx, dy, r] of [[-4, 11, 5], [4, 12, 5], [0, 17, 6]])
      oval(x + dx * s, y - dy * s, r * s, r * s, (u, v) => mix([120, 208, 80], [24, 104, 48], (u + v) * 0.5 + 0.45))
  }
  tree(92, 63, 0.7); tree(222, 64, 0.8); tree(62, 70, 1.2); tree(246, 76, 1.5); tree(22, 84, 2)

  // The start banner over the road.
  const top = 26, left = 113, right = 217
  for (const post of [left, right]) for (let y = top; y < 71; y++) for (let x = 0; x < 4; x++) set(post + x, y, x < 2 ? [240, 240, 240] : [152, 160, 176])
  for (let y = 0; y < 13; y++) for (let x = left - 2; x < right + 6; x++)
    set(x, top + y, y === 0 || y === 12 ? [24, 32, 48] : (Math.floor((x - left) / 4) + Math.floor((y - 1) / 4)) % 2 ? [248, 248, 248] : [32, 40, 56])

  return { name: 'Our own test picture', source: { width, height, data }, groups: [], wrap: { x: 'clamp', y: 'clamp' }, pairing: 'direct' }
}
