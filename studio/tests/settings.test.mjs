import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { backdrop, contrast, pageFor, readValues, settings, storageKey } from '../src/settings.ts'

const start = { colours: 'asphalt', backdrop: 'match', backdropColour: '#6d5a80', size: 'medium', preview: 'medium', side: 'medium' }
const stored = values => JSON.stringify({ values, page: pageFor({ ...start, ...values }) })

test('settings that are missing, damaged or unknown are as they start', () => {
  for (const text of [null, undefined, '', '{', 'null', '7', '[]', '{"values":null}', '{"values":"green"}', stored({ colours: 'pink', size: 3, backdropColour: 'red' })]) {
    assert.deepEqual(readValues(text), start, String(text))
  }
  assert.deepEqual(readValues(stored({ colours: 'green', backdrop: 'own', backdropColour: '#123abc', old: 'x' })), { ...start, colours: 'green', backdrop: 'own', backdropColour: '#123abc' })
})

const css = fs.readFileSync(path.join(import.meta.dirname, '../src/style.css'), 'utf8')
const block = selector => {
  const from = css.indexOf(`${selector} {`)
  assert.ok(from >= 0, `${selector} is missing in style.css`)
  return Object.fromEntries([...css.slice(from, css.indexOf('}', from)).matchAll(/(--[\w-]+): (#[0-9a-f]{6});/g)].map(m => [m[1], m[2]]))
}

test('everything can be read in every scheme, on everything that can lie behind the textures', () => {
  const [colours, behind] = settings.map(s => s.choices.map(([value]) => value))
  const own = ['#000000', '#ffffff', '#767676', '#777777', '#d1232a', '#00ff00', '#0000ff', '#6d5a80'].map(backdrop)
  const text = [
    ['--ink', '--paper'], ['--muted', '--paper'], ['--accent', '--paper'], ['--accent-deep', '--paper'], ['--off-ink', '--paper'], ['--off-ink', '--off'],
    ['--ink', '--hover'], ['--accent', '--hover'], ['--muted', '--hover'], ['white', '--main'], ['white', '--main-deep'], ['white', '--head'], ['white', '--sign'],
    ['white', '--tag'], ['--call-ink', '--call'], ['--alert-ink', '--alert'], ['--marker-ink', '--marker'], ['--tarmac-ink', '--tarmac'], ['--tarmac-ink', '--stage'], // The first also covers focus and ticks on it.
  ]
  const shapes = [['--main', '--paper'], ['--accent', '--paper'], ['--line-strong', '--paper'], ['--call', '--sign'], ['--selection', '--tarmac']]
  for (const colour of colours) {
    const scheme = { white: '#ffffff', ...block(':root'), ...(colour === 'asphalt' ? {} : block(`:root[data-colours="${colour}"]`)) }
    for (const over of [{}, ...behind.filter(b => b === 'dark' || b === 'light').map(b => block(`:root[data-backdrop="${b}"]`)), ...own]) {
      const all = { ...scheme, ...over }
      for (const [pairs, least] of [[text, 4.5], [shapes, 3]]) for (const [a, b] of pairs) {
        const value = contrast(all[a], all[b])
        assert.ok(value >= least, `${colour} ${JSON.stringify(over)}: ${a} on ${b} is ${value.toFixed(2)}, not ${least}`)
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
  const { dataset, style } = run(stored({ colours: 'blue', backdrop: 'own', backdropColour: '#ffffff' }))
  assert.deepEqual(dataset, { colours: 'blue', backdrop: 'own', size: 'medium', preview: 'medium', side: 'medium' })
  assert.equal(style['--tarmac-ink'], '#000000')
  for (const text of [null, '', '{', 'null', '{"page":null}', '{"page":{}}']) assert.deepEqual(run(text), { dataset: {}, style: {} })
  vm.runInNewContext(code, {})
})
