import test from 'node:test'
import assert from 'node:assert/strict'
import { encode, decode } from 'fast-png'
import { zipSync, unzipSync } from 'fflate'
import { dimensions, encodeTexture, importFiles, makeKey, readPng, readZip, writePack } from '../src/pack.ts'

const zero = { width: 8, height: 8, data: new Uint8Array(256) }
const native = { ...zero, data: Uint8Array.from(zero.data, (_, i) => i % 4 === 3 ? 0 : i) }
const key = await makeKey(native)
const makeFile = (name, data) => new File([data], name)
const png = encode(native)

test('native loader key hashes decoded bytes including RGB at zero alpha', async () => {
  assert.equal(await makeKey(zero), '8x8-5341e6b2646979a70e57653007a1f310169421ec9bdd9f1a5648f75ade005af1.png')
  assert.notEqual(key, await makeKey(zero))
  const [tile] = await importFiles([makeFile(key, png)])
  assert.deepEqual(tile.source, native)
  await assert.rejects(importFiles([makeFile(key, encode(zero))]), /does not match/)
})

test('folders in ZIPs flatten once, duplicate keys fail', async () => {
  const zip = zipSync({ ['originals/' + key]: png, 'note.txt': new Uint8Array() })
  const [item] = await importFiles([makeFile('demo.zip', zip)])
  assert.equal(item.key, key)
  assert.throws(() => readZip(zipSync({ [key]: png, ['b/' + key]: png })), /Duplicate/)
  await assert.rejects(importFiles([makeFile('demo.zip', zip), makeFile(key, png)]), /Duplicate/)
})

test('dimension, aspect and native-name validation precede output', () => {
  for (const bad of [key.toUpperCase(), '../' + key, '12x8-' + key.slice(4), 'demo.png'])
    assert.throws(() => dimensions(bad))
  for (const [width, height] of [[8,8],[24,24],[16,32],[8192,8192]])
    assert.throws(() => encodeTexture(key, { width, height, data: new Uint8Array(width * height * 4) }), /uniform/)
  // The scale of 32 is fine here, only the size is not.
  assert.throws(() => encodeTexture(`256x256-${'0'.repeat(64)}.png`, { width: 8192, height: 8192, data: new Uint8Array() }), /4096/)
  assert.throws(() => encodeTexture(key, { width: 16, height: 16, data: new Uint8Array(1023) }), /matching/)
  assert.throws(() => readPng(key, new Uint8Array(48), true))
})

test('pack emits just the original filename and exact RGBA8 replacement', async () => {
  const scaled = {width: 32, height: 32, data: Uint8Array.from({length: 4096}, (_, i) => i)}
  const steps = []
  const { zip, ...sizes } = await writePack([{key}], () => encodeTexture(key, scaled), { report: (...n) => steps.push(n) })
  const files = unzipSync(zip)
  assert.deepEqual(steps, [[1, 1]])
  assert.deepEqual(Object.keys(files), [key])
  assert.deepEqual(readPng(key, files[key], false), scaled)
  assert.equal(decode(files[key]).channels, 4)
  assert.deepEqual(sizes, { textures: 1, packed: files[key].length, decoded: 4096 })
})

test('an RGB image is read as opaque RGBA', () => {
  const rgb = Uint8Array.from({ length: 768 }, (_, i) => i)
  const { data } = readPng(key, encode({ width: 16, height: 16, data: rgb, channels: 3 }), false)
  assert.deepEqual(data, Uint8Array.from({ length: 1024 }, (_, i) => i % 4 === 3 ? 255 : rgb[(i >> 2) * 3 + i % 4]))
})

test('wide and tall textures keep their shape next to each other', async () => {
  const shapes = [[8, 16, 2], [64, 16, 4], [16, 128, 8]].map(([w, h, scale], i) => ({ key: `${w}x${h}-${String(i).repeat(64)}.png`,
    big: { width: w * scale, height: h * scale, data: Uint8Array.from({ length: w * h * scale * scale * 4 }, (_, n) => n * (i + 3)) } }))
  const pack = await writePack(shapes, async item => {
    await wait(item === shapes[0] ? 15 : 1)
    const png = encodeTexture(item.key, item.big)
    assert.equal(png.buffer.byteLength, png.length)
    return png
  }, { lanes: 2 })
  const files = unzipSync(pack.zip)
  for (const { key, big } of shapes) assert.deepEqual(readPng(key, files[key], false), big)
  assert.equal(pack.textures, 3)
})

const keys = Array.from({ length: 7 }, (_, i) => ({ key: `8x8-${String(i).repeat(64)}.png` }))
const flat = size => encode({ width: size, height: size, data: new Uint8Array(size * size * 4), channels: 4 })
const wait = ms => new Promise(done => setTimeout(done, ms))

test('one texture at a time by default, several lanes keep the ZIP in order', async () => {
  for (const lanes of [undefined, 3, 20]) {
    let running = 0, most = 0
    const finished = [], counts = [], sizes = [16, 32, 16, 64, 16, 16, 32]
    const pack = await writePack(keys, async item => {
      const i = keys.indexOf(item)
      most = Math.max(most, ++running)
      await wait([25, 1, 12, 1, 6, 1, 1][i])
      running--; finished.push(i)
      return flat(sizes[i])
    }, { lanes, report: (done, total) => counts.push([done, total]) })
    const files = unzipSync(pack.zip)
    assert.equal(most, Math.min(lanes ?? 1, 7))
    if (lanes) assert.notDeepEqual(finished, [0, 1, 2, 3, 4, 5, 6])
    assert.deepEqual(Object.keys(files), keys.map(k => k.key))
    assert.deepEqual(keys.map(k => decode(files[k.key]).width), sizes)
    assert.deepEqual(counts, keys.map((_, i) => [i + 1, 7]))
    assert.equal(pack.decoded, sizes.reduce((n, s) => n + s * s * 4, 0))
    assert.equal(pack.packed, sizes.reduce((n, s) => n + flat(s).length, 0))
  }
})

test('a free lane takes the next texture, and the list may change meanwhile', async () => {
  const list = [...keys], started = []
  let release
  const job = writePack(list, item => {
    started.push(item)
    return started.length === 1 ? new Promise(done => { release = () => done(flat(16)) }) : flat(16)
  }, { lanes: 2 })
  await wait(5)
  assert.deepEqual(started, keys)
  list.length = 1
  release()
  assert.equal((await job).textures, 7)
})

test('cancel before, between and during a texture that never finishes', async () => {
  const early = new AbortController, reason = Error('stopped')
  let made = 0
  early.abort(reason)
  await assert.rejects(writePack(keys, () => { made++; return flat(16) }, { signal: early.signal }), e => e === reason)
  assert.equal(made, 0)

  const between = new AbortController
  await assert.rejects(writePack(keys, async () => { made++; return flat(16) },
    { signal: between.signal, report: n => n === 2 && between.abort(reason) }), e => e === reason)
  assert.equal(made, 2)

  const during = new AbortController, seen = []
  const job = writePack(keys, (item, signal) => { seen.push(signal); return new Promise(() => {}) }, { lanes: 2, signal: during.signal })
  setTimeout(() => during.abort(reason), 5)
  await assert.rejects(job, e => e === reason)
  assert.equal(seen.length, 2)
  assert.ok(seen.every(s => s.aborted))

  // Textures that finish after the cancel are not reported.
  const late = new AbortController, reports = []
  const slow = writePack(keys, async () => { await wait(10); return flat(16) }, { lanes: 2, signal: late.signal, report: n => reports.push(n) })
  setTimeout(() => late.abort(reason), 2)
  await assert.rejects(slow, e => e === reason)
  await wait(20)
  assert.deepEqual(reports, [])
})

test('the first failure stops every lane, later failures stay quiet', async () => {
  const loose = []
  const note = e => loose.push(e)
  process.on('unhandledRejection', note)
  const signals = []
  let made = 0
  await assert.rejects(writePack(keys, async (_, signal) => {
    const n = made++
    signals.push(signal)
    if (n === 1) throw Error('first')
    await wait(5)
    throw Error('later')
  }, { lanes: 3 }), /first/)
  assert.ok(signals.every(s => s.aborted))
  await wait(20)
  process.off('unhandledRejection', note)
  assert.equal(made, 3)
  assert.deepEqual(loose, [])
})

test('empty lists, duplicates and bad keys are refused before any work', async () => {
  const never = () => assert.fail('no texture may be made')
  await assert.rejects(writePack([], never), /at least one/)
  await assert.rejects(writePack([...keys, keys[3]], never), /Duplicate/)
  await assert.rejects(writePack([...keys, { key: 'demo.png' }], never), /capture filename/)
  for (const lanes of [0, 1.5, NaN]) await assert.rejects(writePack(keys, never, { lanes }), /Lanes/)
})

test('a finished PNG must be RGBA8 at a valid scale of its key', async () => {
  const image = (width, height, channels, depth) => encode({ width, height, channels, depth,
    data: new (depth === 16 ? Uint16Array : Uint8Array)(width * height * channels) })
  for (const [bytes, message] of [[image(24, 24, 4, 8), /uniform/], [image(16, 32, 4, 8), /uniform/], [image(8, 8, 4, 8), /uniform/],
    [image(16, 16, 3, 8), /RGBA/], [image(16, 16, 4, 16), /RGBA/], [new Uint8Array(100), /Expected a PNG/],
    [flat(16).subarray(0, 20), /Expected a PNG/], [undefined, /Expected a PNG/]])
    await assert.rejects(writePack([{ key }], () => bytes), message)
  let made = 0
  await assert.rejects(writePack(keys, async () => { if (made++) await wait(3); return made === 1 ? flat(24) : flat(16) }, { lanes: 2 }), /uniform/)
  await wait(20)
  assert.equal(made, 2) // One bad file also stops the other lane.
})

test('the ZIP limit counts compressed bytes, decoded pixels are only reported', async () => {
  const large = Array.from({ length: 5 }, (_, i) => ({ key: `128x128-${String(i).repeat(64)}.png` }))
  const small = flat(4096)
  const pack = await writePack(large, () => small)
  assert.equal(pack.decoded, 5 * 4096 * 4096 * 4) // 320 MiB of pixels in a small ZIP
  assert.ok(pack.zip.length < 5 * 2 ** 20)
  const padded = new Uint8Array(64 * 2 ** 20 + 1), full = padded.subarray(0, -1), reports = []
  padded.set(flat(16))
  await assert.rejects(writePack(keys, () => padded), /64 MiB/)
  const nine = Array.from({ length: 9 }, (_, i) => ({ key: `8x8-${String(i).repeat(64)}.png` }))
  await assert.rejects(writePack(nine, () => full, { report: n => reports.push(n) }), /export limit/)
  assert.deepEqual(reports, [1, 2, 3, 4, 5, 6, 7, 8]) // Exactly 512 MiB still fits.
})
