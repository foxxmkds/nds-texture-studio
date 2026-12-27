import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { backdrop, colours, contrast, dragged, favourite, pageFor, readValues, settings, storageKey } from '../src/settings.ts'

const start = { colour: 'red', page: 'dark', backdrop: 'match', backdropColour: '#6d5a80', layout: 'both', size: 'medium', side: '', split: '' }
const stored = values => JSON.stringify({ values, page: pageFor({ ...start, ...values }) })

test('settings that are missing, damaged or unknown are as they start', () => {
  for (const text of [null, undefined, '', '{', 'null', '7', '[]', '{"values":null}', '{"values":"green"}', stored({ colour: 'red', size: 3, backdropColour: 'red', side: 'wide', split: 40 }), '{"values":{"colour":"toString","colours":"toString"}}']) {
    assert.deepEqual(readValues(text), start, String(text))
  }
  assert.deepEqual(readValues(stored({ colour: 'mint', backdrop: 'own', backdropColour: '#123abc', side: '41.5', split: '900', old: 'x' })), { ...start, colour: 'mint', backdrop: 'own', backdropColour: '#123abc', side: '41.5', split: '85' })
  assert.deepEqual([dragged('side', 3), dragged('side', 33.333), dragged('side', NaN)], ['20', '33.3', ''])
})

test('the colours of the first version are still the ones that were chosen', () => {
  const old = colours => readValues(JSON.stringify({ values: { colours, backdrop: 'dark', size: 'large', preview: 'small', side: 'wide' } }))
  assert.deepEqual(old('green'), { ...start, colour: 'forest', page: 'light', backdrop: 'dark', size: 'large' })
  assert.deepEqual(old('blue'), { ...start, colour: 'blue', page: 'light', backdrop: 'dark', size: 'large' })
  assert.deepEqual(old('asphalt'), { ...start, backdrop: 'dark', size: 'large' })
})

const css = fs.readFileSync(path.join(import.meta.dirname, '../src/style.css'), 'utf8')
const block = selector => {
  const from = css.indexOf(`${selector} {`)
  assert.ok(from >= 0, `${selector} is missing in style.css`)
  return Object.fromEntries([...css.slice(from, css.indexOf('}', from)).matchAll(/(--[\w-]+): (#[0-9a-f]{6}|var\(--[\w-]+\));/g)].map(m => [m[1], m[2]]))
}

test('the page starts in the colour that style.css has', () => {
  const css = block(':root')
  for (const [name, value] of Object.entries(favourite('red', 'dark'))) assert.equal(css[name], value, name)
})

test('everything can be read in every colour, on everything that can lie behind the textures', () => {
  const own = ['#000000', '#ffffff', '#767676', '#777777', '#d1232a', '#00ff00', '#0000ff', '#6d5a80'].map(backdrop)
  const text = [
    ['--ink', '--paper'], ['--muted', '--paper'], ['--accent', '--paper'], ['--accent-deep', '--paper'], ['--off-ink', '--paper'], ['--off-ink', '--off'],
    ['--ink', '--hover'], ['--accent', '--hover'], ['--accent-deep', '--hover'], ['--muted', '--hover'], ['--main-ink', '--main'], ['--main-ink', '--main-deep'],
    ['--head-ink', '--head'], ['--call-ink', '--call'], ['--alert-ink', '--alert'], ['--marker-ink', '--marker'],
    ['--tarmac-ink', '--tarmac'], ['--tarmac-ink', '--stage'], // The first also covers focus and ticks on it.
  ]
  // Lines and knobs. --main itself may be close to the paper, so it always has a line in --main-edge.
  const shapes = [['--main-edge', '--paper'], ['--main-edge', '--shell'], ['--accent', '--shell'], ['--line-strong', '--paper'], ['--selection', '--tarmac']]
  for (const page of ['light', 'dark']) for (const colour in colours) {
    const scheme = { ...block(':root'), ...(page === 'light' && block(':root[data-page="light"]')), ...favourite(colour, page) }
    for (const over of [{}, ...['dark', 'light'].map(b => block(`:root[data-backdrop="${b}"]`)), ...own]) {
      const all = { ...scheme, ...over }
      const value = name => (all[name].startsWith('var') ? value(all[name].slice(4, -1)) : all[name])
      for (const [pairs, least] of [[text, 4.5], [shapes, 3]]) for (const [a, b] of pairs) {
        const got = contrast(value(a), value(b))
        assert.ok(got >= least, `${colour} ${page} ${JSON.stringify(over)}: ${a} on ${b} is ${got.toFixed(2)}, not ${least}`)
      }
    }
  }
})

test('early.js puts the stored settings on the page, and survives nonsense', () => {
  const code = fs.readFileSync(path.join(import.meta.dirname, '../public/early.js'), 'utf8')
  const run = text => {
    const dataset = {}, style = {}
    const documentElement = { dataset, style: { setProperty: (name, value) => { style[name] = value } } }
    vm.runInNewContext(code, { document: { documentElement }, localStorage: { getItem: key => (key === storageKey ? text : null) } })
    return { dataset, style }
  }
  const { dataset, style } = run(stored({ colour: 'blue', page: 'light', backdrop: 'own', backdropColour: '#ffffff', split: '40' }))
  assert.deepEqual(dataset, { colour: 'blue', page: 'light', backdrop: 'own', layout: 'both', size: 'medium', split: 'own' })
  assert.deepEqual([style['--main'], style['--split'], style['--side-share']], [colours.blue.hex, '40cqh', undefined])
  assert.equal(style['--tarmac-ink'], '#000000')
  for (const text of [null, '', '{', 'null', '{"page":null}', '{"page":{}}']) assert.deepEqual(run(text), { dataset: {}, style: {} })
  vm.runInNewContext(code, {})
})
