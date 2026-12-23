import test from 'node:test'
import assert from 'node:assert/strict'
import { encode } from 'fast-png'
import { zipSync } from 'fflate'
import { finder, readOwn } from '../src/own.ts'
import { encodeTexture, makeKey, readPng } from '../src/pack.ts'

const pixels = (width, height, seed = 0) => ({ width, height, data: Uint8Array.from({ length: width * height * 4 }, (_, i) => (i * 7 + seed) % 256) })
const file = (name, bytes, key) => ({ name, file: new Blob([bytes]), key })
const road = { key: await makeKey(pixels(8, 8)), name: 'road' }
const sky = { key: await makeKey(pixels(16, 8)), name: 'Sky' }
const twins = [{ key: await makeKey(pixels(8, 8, 1)), name: 'twin' }, { key: await makeKey(pixels(8, 8, 2)), name: 'twin' }]
const textures = [road, sky, ...twins]
const png = (t, scale, seed) => {
  const [w, h] = t.key.split('-')[0].split('x').map(Number)
  return encodeTexture(t.key, pixels(w * scale, h * scale, seed))
}

test('finds the texture by its fingerprint, also with additions, or by a name that is used once', () => {
  const find = finder(textures)
  assert.deepEqual(find(`some/folder/${road.key}`), { key: road.key, sure: true })
  assert.deepEqual(find(road.key.replace('.png', ' (1).png')), { key: road.key, sure: true })
  assert.deepEqual(find(road.key.toUpperCase()), { key: road.key, sure: true })
  assert.deepEqual(find('sky.PNG'), { key: sky.key })
  assert.equal(find('twin.png').shared, true)
  assert.equal(find('other.png').key, undefined)
  assert.equal(find('other.png').shared, false)
  assert.equal(find(`8x8-${'0'.repeat(64)}.png`).key, undefined)
})

test('takes PNGs and packs, keeps every pixel and reports the rest', async () => {
  const pack = zipSync({ [`pack/${road.key}`]: png(road, 4, 5), 'pack/preview.png': png(road, 2), 'pack/readme.txt': new Uint8Array(3), '__MACOSX/._x.png': new Uint8Array(3) })
  const { added, unknown, failed } = await readOwn([file('pack.zip', pack), file('sky.png', png(sky, 2, 9))], textures)
  assert.deepEqual(added.map(t => [t.key, t.width, t.height]), [[road.key, 32, 32], [sky.key, 32, 16]])
  assert.deepEqual(readPng(road.key, added[0].png, false).data, pixels(32, 32, 5).data)
  assert.deepEqual(unknown, ['preview.png'])
  assert.deepEqual(failed, [])
})

test('a fingerprint in the name wins over the place of the drop, other names do not', async () => {
  const { added } = await readOwn([file(sky.key, png(sky, 8), road.key), file('Sky.png', png(road, 2), road.key)], textures)
  assert.deepEqual(added.map(t => t.key), [sky.key, road.key])
  const chosen = await readOwn([{ ...file(sky.key, png(road, 8), road.key), chosen: true }], textures)
  assert.deepEqual(chosen.added.map(t => t.key), [road.key])
})

test('a damaged image in a pack does not take the others with it', async () => {
  const zip = zipSync({ [road.key]: png(road, 4), [sky.key]: png(sky, 4), 'other.txt': new Uint8Array(9) }, { level: 6 })
  zip.fill(255, 30 + road.key.length, 30 + road.key.length + 40) // The start of the first image.
  const { added, failed } = await readOwn([file('pack.zip', zip)], textures)
  assert.deepEqual(added.map(t => t.key), [sky.key])
  assert.deepEqual(failed.map(f => f.reason), ['It is damaged in the ZIP.'])
})

test('images without transparency keep their pixels and do not grow', async () => {
  const size = 256, data = new Uint8Array(size * size * 3)
  let x = 7
  for (let i = 0; i < data.length; i++) data[i] = 90 + 60 * Math.sin(i / 700) + ((x = (x * 48271) % 2147483647) % 5) // Soft, with a little noise.
  const rgb = encode({ width: size, height: size, channels: 3, depth: 8, data })
  const { added } = await readOwn([file('x.png', rgb, road.key)], textures)
  const back = readPng(road.key, added[0].png, false).data
  for (let i = 0; i < size * size; i++) if (back[i * 4] !== data[i * 3] || back[i * 4 + 1] !== data[i * 3 + 1] || back[i * 4 + 2] !== data[i * 3 + 2] || back[i * 4 + 3] !== 255) assert.fail(`pixel ${i}`)
  assert.ok(added[0].png.length < rgb.length * 1.15, `${added[0].png.length} from ${rgb.length}`)
})

test('takes every kind of PNG that an editor writes', async () => {
  const size = 16, count = size * size
  const at = (i, seed = 0) => (i * 37 + seed) % 256
  const back = async data => {
    const { added, failed } = await readOwn([file('x.png', encode({ width: size, height: size, ...data }), road.key)], textures)
    assert.deepEqual(failed, [])
    return readPng(road.key, added[0].png, false).data
  }
  const check = (data, expected) => { for (let i = 0; i < count; i++) assert.deepEqual([...data.subarray(i * 4, i * 4 + 4)], expected(i), `pixel ${i}`) }
  check(await back({ channels: 1, depth: 8, data: Uint8Array.from({ length: count }, (_, i) => at(i)) }), i => [at(i), at(i), at(i), 255])
  check(await back({ channels: 2, depth: 8, data: Uint8Array.from({ length: count * 2 }, (_, i) => at(i)) }), i => [at(i * 2), at(i * 2), at(i * 2), at(i * 2 + 1)])
  check(await back({ channels: 3, depth: 16, data: Uint16Array.from({ length: count * 3 }, (_, i) => at(i) * 257) }), i => [at(i * 3), at(i * 3 + 1), at(i * 3 + 2), 255])
  check(await back({ channels: 1, depth: 1, data: Uint8Array.from({ length: count / 8 }, () => 0b10110010) }), i => { const v = 0b10110010 >> 7 - i % 8 & 1 ? 255 : 0; return [v, v, v, 255] })
})

test('refuses small interlaced PNGs, which would come out wrong', async () => {
  const bytes = encode({ width: 16, height: 16, channels: 1, depth: 1, data: new Uint8Array(32) })
  bytes[28] = 1
  const { added, failed } = await readOwn([file('x.png', bytes, road.key)], textures)
  assert.equal(added.length, 0)
  assert.match(failed[0].reason, /interlacing/)
})

test('reports a second image for the same texture, names of several textures and files it may not read', async () => {
  const locked = { name: 'locked.png', file: { size: 5, arrayBuffer: () => Promise.reject(Error('NotReadableError')) } }
  const { added, failed, unknown } = await readOwn([
    file(road.key, png(road, 2, 1)), locked, file(road.key.replace('.png', ' (1).png'), png(road, 2, 2)), file('twin.png', png(road, 2)), file('sky.png', png(sky, 2)),
  ], textures)
  assert.deepEqual(added.map(t => t.key), [road.key, sky.key])
  assert.deepEqual(readPng(road.key, added[0].png, false).data, pixels(16, 16, 1).data)
  assert.deepEqual(failed.map(f => f.name), ['locked.png', `${road.key.slice(0, 12)}… (1).png`, 'twin.png'])
  assert.match(failed[2].reason, /Several textures/)
  assert.deepEqual(unknown, [])
})

test('reads a large pack in parts', async () => {
  const many = await Promise.all(Array.from({ length: 5 }, async (_, i) => ({ key: await makeKey(pixels(128, 128, i)), name: `t${i}` })))
  const noise = i => { let x = i + 1; const data = new Uint8Array(1024 * 1024 * 4).map(() => (x = (x * 48271) % 2147483647) & 255); return encodeTexture(many[i].key, { width: 1024, height: 1024, data }) }
  const pngs = many.map((_, i) => noise(i))
  assert.ok(pngs[0].length * 5 > 18e6)
  const { added, failed } = await readOwn([file('pack.zip', zipSync(Object.fromEntries(many.map((t, i) => [t.key, pngs[i]])), { level: 0 }))], many)
  assert.deepEqual(failed, [])
  assert.deepEqual(added.map(t => t.key), many.map(t => t.key))
  added.forEach((t, i) => assert.deepEqual(Buffer.compare(t.png, pngs[i]), 0))
})

test('says what is wrong with an image, and still takes the others', async () => {
  const flat = encodeTexture(road.key, pixels(8, 8), true)
  const { added, failed } = await readOwn([
    file('a.png', flat, road.key), file('b.png', new Uint8Array(100), road.key), file('c.zip', new Uint8Array([0x50, 0x4b, 9, 9])),
    file('sky.png', png(sky, 4)), file('d.png', png(sky, 4).slice(0, 80), sky.key),
  ], textures)
  assert.deepEqual(added.map(t => t.key), [sky.key])
  assert.deepEqual(failed.map(f => f.name), ['a.png', 'b.png', 'c.zip', 'd.png'])
  assert.equal(failed[0].reason, 'It is 8 × 8. It must be 2, 4, 8, 16 or 32 times 8 × 8, for example 32 × 32.')
  assert.equal(failed[1].reason, 'It is not a PNG image.')
})

test('nothing but the picture stays in the file', async () => {
  const bytes = png(road, 2)
  const text = new TextEncoder().encode('tEXtAuthor\0Someone')
  const chunk = new Uint8Array(text.length + 8)
  new DataView(chunk.buffer).setUint32(0, text.length - 4)
  chunk.set(text, 4)
  const { crc32 } = await import('node:zlib')
  new DataView(chunk.buffer).setUint32(chunk.length - 4, crc32(text))
  const { added } = await readOwn([file('x.png', new Uint8Array([...bytes.slice(0, 33), ...chunk, ...bytes.slice(33), ...text]), road.key)], textures)
  assert.equal(Buffer.from(added[0].png).includes('Someone'), false)
  assert.deepEqual(Buffer.compare(added[0].png, bytes), 0)
})
