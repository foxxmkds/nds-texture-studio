import test from 'node:test'
import assert from 'node:assert/strict'
import { plainFilter } from '../src/filters.ts'
import { pageFor, readValues } from '../src/settings.ts'
import { backupFor, filtersInLink, linkFor, newOnes, readBackup } from '../src/share.ts'

const page = 'https://example.org/studio/?x=1'
const make = (name, more = {}) => ({ ...plainFilter, id: 'own-0', name, ...more })
let n = 0
const newId = () => `own-new${n++}`

test('a link brings filters along, whatever their names are', () => {
  const filters = ['Winter', 'Äpfel & Öl', "it's (~;#=.%_*!)", '夕焼け', '🏁 race', '-'].map((name, i) => make(name, { base: ['none', 'sunny', 'vivid', 'evening'][i % 4], baseStrength: 40 + i, brightness: -1 - i, contrast: i, colour: -100, warmth: 100, hue: -35, tint: 75, tintColour: '#0a1b2c', strength: 55, detail: 20 }))
  const link = linkFor(`${page}#filters=old`, filters)
  assert.match(link, /^https:\/\/example\.org\/studio\/\?x=1#filters=[\w%~;-]+$/) // Nothing that a chat takes for the end of a link.
  assert.deepEqual(filtersInLink(new URL(link).hash), { filters, missing: 0 })
  // This form is out there in chats and bookmarks. It must always work.
  const old = '#filters=Winter~sunny~80~-5~10~0~-60~0~30~0a1b2c~90~15'
  assert.equal(new URL(linkFor(page, filtersInLink(old).filters)).hash, old)
  assert.ok(linkFor('', [make('Winter')]).length < 60)
})

test('damaged links and files bring nothing, or only what makes sense', () => {
  for (const hash of ['', '#', '#top', '#filter=x']) assert.equal(filtersInLink(hash), null)
  for (const text of ['', 'Winter', 'Winter~sunny~80', '%E0%A4%A~none~100~0~0~0~0~0~0~ffffff~100~0', '~none~100~0~0~0~0~0~0~ffffff~100~0']) assert.deepEqual(filtersInLink(`#filters=${text}`), { filters: [], missing: 1 }, text)
  assert.deepEqual(filtersInLink('#filters=A~__proto__~x~999~-999~~NaN~0~0~zz~1e9~0;B'), { filters: [make('A', { brightness: 100, contrast: -100, strength: 100 })], missing: 1 })
  const many = filtersInLink(`#filters=${Array(5000).fill('A~none~100~0~0~0~0~0~0~ffffff~100~0').join(';')}`)
  assert.deepEqual([many.filters.length, many.missing], [1000, 4000])
  for (const text of ['', '{', 'null', '[]', '7', '{}', '{"filters":[]}']) assert.equal(readBackup(text), null, text)
  assert.deepEqual(readBackup('{"page":"NDS Texture Studio","filters":[null,{"id":"x"},7],"settings":[]}'), { filters: [], missing: 3, settings: readValues(null) })
})

test('a file keeps all filters and settings', () => {
  const filters = [make('A', { hue: 12 }), make('B', { id: 'own-1', tint: 50 })]
  const settings = { ...readValues(null), colour: 'mint', page: 'light', side: '41.5' }
  assert.deepEqual(readBackup(backupFor(filters, settings)), { filters, missing: 0, settings })
  const all = Array.from({ length: 400 }, (_, i) => make(`F ${i}`, { id: `own-${i}` }))
  assert.deepEqual(readBackup(backupFor(all, settings)).filters, all)
  // Half an emoji cannot be put into a link.
  const odd = readBackup(backupFor([make('a\ud800b')], settings)).filters
  assert.equal(filtersInLink(new URL(linkFor(page, odd)).hash).filters[0].name, 'ab')
  assert.ok(pageFor(settings).style['--side-share'])
})

test('new filters never replace the ones the visitor has', () => {
  const mine = [make('Winter', { id: 'own-a', warmth: -60 }), make('A name of 24 characters.', { id: 'own-b' })]
  assert.deepEqual(newOnes(mine.map(f => ({ ...f, id: 'own-z' })), mine, newId), [])
  const got = newOnes([make('Winter', { id: 'own-a', warmth: 10 }), make('Winter', { warmth: 20 }), make('Winter', { warmth: 20 }), make('A name of 24 characters.', { hue: 5 })], mine, newId)
  assert.deepEqual(got.map(f => f.name), ['Winter 2', 'Winter 3', 'A name of 24 character 2'])
  const flags = filtersInLink(linkFor('', newOnes([make(`a${'🏁'.repeat(11)}`)], [make(`a${'🏁'.repeat(11)}`, { hue: 1 })], newId)))
  assert.deepEqual(flags.filters.map(f => f.name), [`a${'🏁'.repeat(10)} 2`])
  // Two devices that send each other everything end up with the same filters, once each.
  const lists = [[make('Winter', { id: 'own-1', warmth: 10 })], [make('Winter', { id: 'own-2', warmth: 20 })]]
  for (let i = 0; i < 6; i++) lists[1 - i % 2].push(...newOnes(lists[i % 2], lists[1 - i % 2], newId))
  assert.deepEqual(lists.map(list => list.map(f => `${f.name}: ${f.warmth}`)), [['Winter: 10', 'Winter 2: 20'], ['Winter: 20', 'Winter 2: 10']])
  assert.deepEqual(newOnes([make('Winter 2', { hue: 9 })], [make('Winter'), make('Winter 2')], newId).map(f => f.name), ['Winter 3'])
  // A file brings back everything, also filters that do the same.
  assert.equal(newOnes([make('Copy'), make('Copy 2'), make('Copy 3')], [], newId).length, 3)
  // The same link once more brings nothing, although its filters got a number.
  assert.deepEqual(newOnes([make('Winter', { warmth: 10 }), make('Winter', { warmth: 20 }), make('A name of 24 characters.', { hue: 5 })], [...mine, ...got], newId), [])
  assert.equal(new Set([...got, ...mine].map(f => f.id)).size, 5)
})
