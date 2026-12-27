import test from 'node:test'
import assert from 'node:assert/strict'
import { filterName, nameLength, plainFilter, ranges, readFilters } from '../src/filters.ts'
import { hasTint, identical, lookTitle, sameLook, startOf, starts, tint } from '../src/look.ts'

const filter = change => ({ ...plainFilter, id: 'own-1', name: 'Mine', ...change })
const pixels = (...colours) => ({ width: colours.length, height: 1, data: Uint8Array.from(colours.flatMap(c => [...c, 255])) })
const use = (change, ...colours) => {
  const { data } = tint(pixels(...colours), startOf(filter(change)), true)
  return colours.map((_, i) => [...data.subarray(4 * i, 4 * i + 3)])
}
const light = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b
const some = [[0, 0, 0], [255, 255, 255], [200, 80, 30], [40, 150, 60], [20, 60, 190], [128, 128, 128]]

test('a new filter looks exactly like the look it starts from', () => {
  assert.deepEqual(use({}, ...some), some)
  for (const base of ['sunny', 'vivid', 'evening']) {
    for (const baseStrength of [100, 40]) {
      const made = tint(pixels(...some), { ...starts[base], strength: baseStrength }, true).data
      assert.deepEqual(use({ base, baseStrength }, ...some).flat(), [...made].filter((_, i) => i % 4 < 3), `${base} ${baseStrength}`)
    }
  }
})

test('each slider does what its name says', () => {
  const [red, green, blue] = some.slice(2)
  const [up] = use({ brightness: 50 }, red), [down] = use({ brightness: -50 }, red)
  assert.ok(light(up) > light(red) + 10 && light(down) < light(red) - 10)
  assert.deepEqual(use({ brightness: 100 }, [0, 0, 0], [255, 255, 255]), [[0, 0, 0], [255, 255, 255]])
  const [dark, bright] = use({ contrast: 50 }, [90, 90, 90], [170, 170, 170])
  assert.ok(dark[0] < 80 && bright[0] > 180)
  const [grey] = use({ colour: -100 }, red)
  assert.ok(Math.max(...grey) - Math.min(...grey) <= 1 && Math.abs(light(grey) - light(red)) < 2)
  const [warm] = use({ warmth: 60 }, [128, 128, 128]), [cold] = use({ warmth: -60 }, [128, 128, 128])
  assert.ok(warm[0] > 140 && warm[2] < 116 && cold[0] < 116 && cold[2] > 140)
  const [turned] = use({ hue: 120 }, green)
  assert.ok(turned[2] > turned[1] && turned[2] > turned[0], `green becomes blue: ${turned}`)
  assert.deepEqual(use({ hue: 90 }, some[0], some[1], some[5]), [some[0], some[1], some[5]])
  for (const [i, v] of use({ hue: 180 }, blue)[0].entries()) assert.ok(Math.abs(v - use({ hue: -180 }, blue)[0][i]) <= 1)
  const [black, white, middle] = use({ tint: 100, tintColour: '#ff0000' }, some[0], some[1], some[5])
  assert.deepEqual([black, white], [some[0], some[1]])
  assert.ok(middle[0] > 250 && middle[1] < 6 && middle[2] < 6)
})

test('every value within its range gives colours, and transparency stays', () => {
  for (const [part, ends] of Object.entries(ranges)) for (const value of ends) {
    const from = pixels(...some)
    from.data[3] = 0
    from.data[7] = 90
    const { data } = tint(from, startOf(filter({ [part]: value, base: 'sunny' })), true)
    assert.deepEqual([data[3], data[7], data[11]], [0, 90, 255])
  }
})

test('looks with own filters are told apart', () => {
  const a = startOf(filter({})), b = startOf(filter({ warmth: 10 }))
  assert.equal(lookTitle(a), 'Mine')
  assert.equal(lookTitle(starts.sunny), 'Sunny')
  assert.equal(hasTint(a), true)
  assert.equal(sameLook(a, { ...a }), true)
  assert.equal(sameLook(a, b), false)
  // At strength 0 nothing shows, but the slider must not jump to another look.
  assert.equal(sameLook({ ...a, strength: 0 }, starts.none), true)
  assert.equal(identical({ ...a, strength: 0 }, starts.none), false)
})

test('stored filters come back, and nonsense does not', () => {
  const list = [filter({ warmth: 20, base: 'evening' }), filter({ id: 'own-2', name: 'Two' })]
  assert.deepEqual(readFilters(JSON.stringify(list)), list)
  for (const text of [null, '', 'x', '{}', '[1,null,{}]', '[{"id":"own-1"}]', '[{"id":"sunny","name":"x"}]', '[{"id":"own-1","name":"  "}]']) assert.deepEqual(readFilters(text), [])
  const [odd] = readFilters(JSON.stringify([{ id: 'own-1', name: ` ${'a'.repeat(99)} `, base: 'toString', warmth: 1e9, hue: 'x', tint: -5, tintColour: 'url(x)', extra: 1 }]))
  assert.deepEqual(odd, filter({ name: 'a'.repeat(nameLength), warmth: 100 }))
  assert.equal(readFilters(JSON.stringify([filter({ name: 'Old' }), filter({ name: 'New' })]))[0].name, 'New')
})

test('a filter without a name gets a free one', () => {
  assert.equal(filterName('  My   road ', []), 'My road')
  assert.equal(filterName(' ', []), 'My filter')
  assert.equal(filterName('', [filter({ name: 'My filter' }), filter({ name: 'My filter 2' })]), 'My filter 3')
})
