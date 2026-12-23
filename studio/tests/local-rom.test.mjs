import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { readRom } from '../src/rom.ts'
import { extractTextures } from '../src/textures.ts'
import { courses, gameVariants, groupOf, isMkds, sharedGroup } from '../src/mkds.ts'

const romPath = process.env.NDS_ROM
// Hashes of textures seen in the running game, per course, with the tiling the game used for x and y:
// c clamp, m mirror, r repeat, empty when it was not recorded. Shared textures are listed once.
const known = JSON.parse(fs.readFileSync(new URL('./known-keys.json', import.meta.url), 'utf8'))

test('a local Mario Kart DS ROM gives every texture seen in the running game', { skip: !romPath }, async () => {
  const rom = readRom(new Uint8Array(fs.readFileSync(romPath)))
  assert.ok(isMkds(rom.code), `Expected a Mario Kart DS ROM, got "${rom.code}"`)
  assert.deepEqual(rom.skipped, [])

  const { textures } = await extractTextures(rom.files, groupOf, sharedGroup, gameVariants(rom))
  assert.equal(Object.keys(known).length, 33)
  for (const [group, expected] of Object.entries(known)) {
    const found = new Map(textures.filter(t => t.groups.includes(group)).map(t => [t.key, t]))
    const keys = Object.keys(expected)
    assert.ok(keys.length > 0)
    assert.deepEqual(keys.filter(k => !found.has(k)), [], group)
    // Only the emblems may tile more than seen: one kart model repeats its emblem.
    for (const k of keys) {
      const { name, wrap } = found.get(k)
      const ours = wrap.x[0] + wrap.y[0]
      if (expected[k] && name !== 'emblem') assert.equal(ours, expected[k], `${group}: tiling of ${name} ${k}`)
    }
  }
  const groups = new Set(textures.flatMap(t => t.groups))
  for (const name of courses.flatMap(c => c.courses)) assert.ok(groups.has(name), `${name} has no textures`)
})
