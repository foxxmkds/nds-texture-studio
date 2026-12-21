import test from 'node:test'
import assert from 'node:assert/strict'
import { encode, decode } from 'fast-png'
import { zipSync, unzipSync } from 'fflate'
import { dimensions, importFiles, makeKey, readPng, readZip, writePack } from '../src/pack.ts'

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
    assert.throws(() => writePack([{key}], () => ({width, height}), () => {}))
  assert.throws(() => readPng(key, new Uint8Array(48), true))
})

test('pack emits just the original filename and exact RGBA8 replacement', () => {
  const scaled = {width: 32, height: 32, data: Uint8Array.from({length: 4096}, (_, i) => i)}
  const steps = []
  const files = unzipSync(writePack([{key}], () => scaled, n => steps.push(n)))
  assert.deepEqual(steps, [1])
  assert.deepEqual(Object.keys(files), [key])
  assert.deepEqual(readPng(key, files[key], false), scaled)
  assert.equal(decode(files[key]).channels, 4)
})
