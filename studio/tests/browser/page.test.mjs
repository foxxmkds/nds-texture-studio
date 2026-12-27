// Drives the built page in real browsers. Run `npm run build` first. BROWSERS=firefox limits it to one, ONLY='own images' to some tests.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import * as ort from 'onnxruntime-web/wasm'
import * as playwright from 'playwright-core'
import { buildNitro3d, buildRom, buildSyntheticRom, buildTex0, paletteBytes } from '../build-rom.mjs'
import { applyLook, starts } from '../../src/look.ts'
import { gameVariants, groupOf, sharedGroup } from '../../src/mkds.ts'
import { encodeTexture, readPng, readZip } from '../../src/pack.ts'
import { readRom } from '../../src/rom.ts'
import { models, upscale } from '../../src/scale.ts'
import { extractTextures } from '../../src/textures.ts'
import { serve } from './serve.mjs'

const browsers = (process.env.BROWSERS ?? 'chromium,firefox,webkit').split(',')
const nds = buffer => ({ name: 'game.nds', mimeType: 'application/octet-stream', buffer: Buffer.from(buffer) })
const { rom } = buildSyntheticRom()

async function texturesOf(bytes) {
  const contents = readRom(bytes)
  return (await extractTextures(contents.files, groupOf, sharedGroup, gameVariants(contents))).textures
}

// The same code and model outside the browser say what the pack must hold.
const expected = new Map()
async function expect(choice) {
  if (!expected.has(choice)) expected.set(choice, (async () => {
    ort.env.wasm.numThreads = 1
    const { file, padding } = models[choice]
    const session = await ort.InferenceSession.create(fs.readFileSync(path.join(import.meta.dirname, '../../public/models', file)))
    const run = async (pixels, width, height) => {
      const { result } = await session.run({ pixels: new ort.Tensor('float32', pixels, [1, 3, height, width]) })
      return result.data
    }
    const scaled = new Map()
    for (const t of await texturesOf(rom)) scaled.set(t.key, { groups: t.groups, ...await upscale(t, padding, run) })
    return scaled
  })())
  return expected.get(choice)
}

function assertPack(zip, scaled, groups) {
  const files = readZip(zip)
  const wanted = [...scaled].filter(([, t]) => t.groups.some(g => groups.includes(g)))
  assert.ok(wanted.length > 0)
  assert.deepEqual(Object.keys(files).sort(), wanted.map(([key]) => key).sort())
  for (const [key, want] of wanted) {
    const { width, height, data } = readPng(key, files[key], false)
    assert.deepEqual([width, height], [want.width, want.height])
    let off = 0
    for (let i = 0; i < data.length; i++) {
      const delta = Math.abs(data[i] - want.data[i])
      off = Math.max(off, i % 4 === 3 ? delta * 255 : delta)
    }
    assert.ok(off <= 1, `${key} differs by ${off}`)
  }
}

for (const name of browsers) test(name, { timeout: 600_000 }, async t => {
  const browser = await playwright[name].launch(name === 'chromium' && !process.env.CI ? { channel: 'chrome' } : {})
  t.after(() => browser.close())
  const run = (title, body) => (new RegExp(process.env.ONLY ?? '').test(title) ? t.test(title, body) : undefined)

  // Playwright's WebKit can misplace and stretch mouse positions on a Mac. Two clicks measure that, so it can be corrected.
  const blank = await (await browser.newContext()).newPage()
  await blank.evaluate(() => { window.seen = []; addEventListener('mousedown', e => seen.push([e.clientX, e.clientY]), true) })
  for (const at of [100, 600]) await blank.mouse.click(at, at)
  await blank.waitForFunction(() => window.seen.length === 2)
  const [from, to] = await blank.evaluate(() => window.seen)
  await blank.context().close()
  const exact = Math.hypot(from[0] - 100, from[1] - 100, to[0] - 600, to[1] - 600) < 2
  const aim = (wanted, axis) => 100 + (wanted - from[axis]) * 500 / (to[axis] - from[axis])
  if (!exact) t.diagnostic(`the mouse lands at ${from} instead of 100,100 here and is corrected`)
  async function click(locator, { at = 0.5, clickCount = 1 } = {}) {
    await locator.waitFor()
    await locator.evaluate(async e => { while (e.disabled) await new Promise(r => setTimeout(r, 20)) })
    await locator.scrollIntoViewIfNeeded()
    const box = await locator.boundingBox()
    if (exact) return locator.click({ position: { x: box.width * at, y: box.height / 2 }, clickCount })
    await locator.page().mouse.click(aim(box.x + box.width * at, 0), aim(box.y + box.height / 2, 1), { clickCount })
  }
  async function set(locator, checked) {
    if (await locator.isChecked() !== checked) await click(locator)
    assert.equal(await locator.isChecked(), checked)
  }

  /**
   * A fresh visit. Every request and every page error is kept. When the test ends, the page must not have asked for
   * anything after `ready`, whatever the test did. `tampers` is for tests that send requests themselves.
   */
  async function visit(t, { tampers, answer, init, ...options } = {}) {
    const site = await serve({ answer })
    const context = await browser.newContext({ acceptDownloads: true, ...options })
    const requests = []
    const problems = []
    context.on('request', r => { if (!r.url().startsWith('blob:')) requests.push({ method: r.method(), url: r.url() }) })
    context.setDefaultTimeout(12_000)
    if (init) await context.addInitScript(init)
    const page = await context.newPage()
    page.on('pageerror', e => problems.push(`${e}\n${e.stack}`))
    page.on('console', m => { if (m.type() === 'error') problems.push(m.text()) })
    const seen = () => [...requests.map(r => `${r.method} ${r.url}`), ...site.requests].filter(r => !r.endsWith('/icon.svg')) // The tab icon may come late.
    const visited = { site, context, page, requests, problems }
    marks.set(page, () => { visited.atReady ??= seen() })
    t.after(async () => {
      const after = seen()
      await context.close()
      await site.close().catch(() => {})
      if (tampers) return
      assert.ok(visited.atReady, 'this test never waited for Ready')
      assert.deepEqual(after.filter(r => !visited.atReady.includes(r) || after.indexOf(r) !== after.lastIndexOf(r)), [], 'a request was made after Ready')
      assert.deepEqual(problems, [])
    })
    await page.goto(site.url)
    const goOffline = async () => { await context.setOffline(true); await site.close() }
    return Object.assign(visited, { goOffline })
  }
  const marks = new Map()
  const ready = async page => {
    await page.getByRole('status').getByText('Ready', { exact: true }).waitFor({ timeout: 30_000 })
    marks.get(page)()
    await page.getByText('4×', { exact: true }).waitFor({ timeout: 30_000 }) // The first texture is on the stage.
  }
  const choose = (page, file) => page.getByLabel('Choose your .nds file').setInputFiles(file)
  const loaded = page => page.getByRole('heading', { name: 'Mario Kart DS', exact: true }).waitFor()
  const course = (page, name) => page.getByRole('checkbox', { name: new RegExp(`^${name}, `) })
  async function openCup(page, name) {
    const cup = page.getByRole('button', { name: new RegExp(`^${name}`), expanded: false })
    await click(cup)
  }
  /** Drops files as the system would. `on` is where. */
  async function drop(page, on, files) {
    const transfer = await page.evaluateHandle(files => {
      const list = new DataTransfer()
      for (const [name, bytes] of files) list.items.add(new File([new Uint8Array(bytes)], name))
      return list
    }, files.map(([name, bytes]) => [name, [...bytes]]))
    for (const type of ['dragenter', 'dragover', 'drop']) await page.locator(on).first().dispatchEvent(type, { dataTransfer: transfer })
  }
  const create = page => page.getByRole('button', { name: 'Create texture pack' })
  async function save(page) {
    const link = page.getByRole('link', { name: /^Save texture pack/ })
    await link.waitFor({ timeout: 60_000 })
    const [download] = await Promise.all([page.waitForEvent('download'), click(link)])
    return { file: download.suggestedFilename(), zip: new Uint8Array(fs.readFileSync(await download.path())) }
  }

  /** The colours on the stage right of the kerb, with the kerb moved to `at` percent. */
  async function pixels(page, at) {
    await page.getByRole('slider', { name: 'Compare original and upscaled' }).fill(String(at))
    return page.evaluate(() => {
      const canvas = document.querySelector('.stage-canvas')
      const { width, height } = canvas
      return [...canvas.getContext('2d').getImageData(width / 4, height / 4, width / 2, height / 2).data]
    })
  }
  const distance = (a, b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length

  await run('makes a pack with each model, without any request after Ready', async t => {
    const { site, page, requests, goOffline } = await visit(t)
    await ready(page)
    await goOffline()
    await choose(page, nds(rom))
    await click(create(page))
    const best = await save(page)
    assert.equal(best.file, 'mario-kart-ds-best-quality-4x.zip')
    assertPack(best.zip, await expect('quality'), ['Mario Circuit', sharedGroup])
    await page.getByText(`${Object.keys(readZip(best.zip)).length} textures: ${sharedGroup}, Mario Circuit`).waitFor()
    await click(page.getByText('1 texture or file was skipped while reading the ROM'))
    await page.getByRole('listitem').filter({ hasText: 'no_palette_tex' }).waitFor()

    await set(page.getByRole('radio', { name: /^Fast/ }), true)
    await openCup(page, 'Mushroom Cup')
    await set(course(page, "Luigi's Mansion"), true)
    await openCup(page, 'Star Cup')
    await set(course(page, 'Mario Circuit'), false)
    await click(create(page))
    const fast = await save(page)
    assert.equal(fast.file, 'mario-kart-ds-fast-4x.zip')
    assertPack(fast.zip, await expect('fast'), ["Luigi's Mansion", sharedGroup])

    for (const { method, url } of requests) {
      assert.equal(method, 'GET')
      assert.ok(url.startsWith(site.url), url)
    }
    assert.ok(site.requests.length >= 5)
    for (const line of site.requests) assert.match(line, /^GET \/studio\//)
  })

  await run('shows what each model really does', async t => {
    const { page } = await visit(t)
    await ready(page)
    await choose(page, nds(rom))
    await loaded(page)
    await ready(page)
    const original = await pixels(page, 100)
    const best = await pixels(page, 0)
    // Different from the original, but the same picture at full strength.
    assert.ok(distance(original, best) > 0.5 && distance(original, best) < 20, `distance ${distance(original, best)}`)
    await set(page.getByRole('radio', { name: /^Fast/ }), true)
    await ready(page)
    const fast = await pixels(page, 0)
    assert.ok(distance(best, fast) > 0.05, 'the picture did not change with the model')
    assert.ok(distance(original, fast) < 20)
  })

  await run('recovers when the upscaler does not load', async t => {
    let broken = true
    const { page, problems } = await visit(t, { tampers: true, answer(pathname, res) {
      if (!broken || !pathname.endsWith(models.fast.file)) return false
      res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'max-age=600' }).end('<h1>Please log in</h1>')
      return true
    } })
    await page.getByRole('status').getByText('The upscaler could not be loaded.').waitFor()
    await page.waitForTimeout(500) // Other downloads must not overwrite the message.
    assert.equal(await page.getByRole('status').getByText('The upscaler could not be loaded.').count(), 1)
    broken = false
    await click(page.getByRole('button', { name: 'Try again' }))
    await ready(page)
    assert.deepEqual(problems.filter(p => !p.includes('arrived damaged') && p !== 'Error'), [])
  })

  await run('shows a stopped worker where the visitor can see it', async t => {
    const { page, problems } = await visit(t, { tampers: true, viewport: { width: 1280, height: 640 } })
    await page.evaluate(() => {
      const post = Worker.prototype.postMessage
      Worker.prototype.postMessage = function (message, ...rest) {
        if (window.crash === 'memory' && message.scale) return void setTimeout(() => this.dispatchEvent(new MessageEvent('message', { data: { name: 'Error', error: 'failed to call OrtRun(). std::bad_alloc' } })))
        if (window.crash && message.scale) return void setTimeout(() => this.dispatchEvent(new ErrorEvent('error', { message: 'killed', cancelable: true })))
        return post.call(this, message, ...rest)
      }
    })
    await ready(page)
    await choose(page, nds(rom))
    await loaded(page)
    await ready(page)
    await page.evaluate(() => { window.crash = true; scrollTo(0, 1e6) })
    await create(page).focus()
    await page.keyboard.press('Enter')
    const alert = page.getByRole('alert').getByText('The browser stopped the upscaler')
    await alert.waitFor()
    const box = await alert.boundingBox()
    assert.ok(box.y >= 0 && box.y + box.height <= 640, `the message is at ${box.y}`)
    await page.waitForFunction(() => document.activeElement?.textContent.trim() === 'Create texture pack')
    await page.evaluate(() => { window.crash = false })
    await page.keyboard.press('Enter')
    await page.getByRole('heading', { name: 'Your texture pack is ready' }).waitFor({ timeout: 60_000 })
    assert.equal(await alert.count(), 0)

    // Opening a course shows one of its textures. A failed preview says so, and a click on that texture tries again.
    await openCup(page, 'Mushroom Cup')
    await page.evaluate(() => { window.crash = 'memory' })
    await click(page.getByRole('button', { name: /^Luigi's Mansion/ }))
    const thumb = page.locator('.tile:has(:checked)')
    await page.getByText('4×, failed').waitFor()
    await alert.waitFor()
    await page.evaluate(() => { window.crash = false })
    await click(thumb)
    await ready(page)
    assert.equal(await alert.count(), 0)
    assert.deepEqual(problems, [])
  })

  await run('does not mix two files', async t => {
    const { page } = await visit(t)
    await ready(page)
    await choose(page, nds(rom))
    await loaded(page)
    await ready(page)
    // While a file is read, no pack can start. A file that is refused ends that state.
    const states = await page.evaluate(async () => {
      const input = document.querySelector('#rom-input'), button = document.querySelector('#create-pack')
      const give = bytes => {
        const list = new DataTransfer()
        list.items.add(new File([bytes], 'x.nds'))
        input.files = list.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
      }
      const until = async test => { while (!test()) await new Promise(r => setTimeout(r)) }
      give(new Uint8Array(60e6))
      const during = button.disabled // At once, also before the first bytes have arrived.
      give(new Uint8Array([0x50, 0x4b, 3, 4]))
      await until(() => document.querySelector('#alert').textContent.includes('ZIP'))
      return { during, after: button.disabled, reading: document.body.classList.contains('is-reading') }
    })
    assert.deepEqual(states, { during: true, after: false, reading: false })
  })

  await run('blocks requests to other sites, also from inside a worker', async t => {
    const html = fs.readFileSync(path.join(import.meta.dirname, '../../dist/index.html'), 'utf8')
    const policy = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src blob:; connect-src 'self'; style-src 'self'; img-src 'self' blob: data:; form-action 'none'; base-uri 'none'"
    assert.match(html, /^<!doctype html>\s*<html lang="en">\s*<head>\s*<meta charset="UTF-8">\s*<meta http-equiv="Content-Security-Policy"/i)
    assert.ok(html.includes(`content="${policy}"`), 'the policy was changed')

    const arrived = []
    const outside = http.createServer((req, res) => {
      arrived.push(req.url)
      res.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/javascript' }).end('0')
    })
    outside.on('upgrade', (req, socket) => { arrived.push(req.url); socket.destroy() })
    await new Promise(resolve => outside.listen(0, '127.0.0.1', resolve))
    t.after(() => { outside.close(); outside.closeAllConnections() })
    const other = `127.0.0.1:${outside.address().port}`
    const attempts = async ([other, own]) => {
      const tried = p => p.then(() => 'sent', () => 'blocked')
      const socket = () => new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://${other}/socket`)
        ws.onopen = resolve
        ws.onerror = reject
      })
      const xhr = () => new Promise((resolve, reject) => {
        const x = new XMLHttpRequest()
        x.onload = resolve
        x.onerror = reject
        x.open('GET', `http://${other}/xhr`)
        x.send()
      })
      return {
        fetch: await tried(fetch(`http://${other}/fetch`)),
        post: await tried(fetch(`http://${other}/post`, { method: 'POST', body: 'x', mode: 'no-cors' })),
        xhr: await tried(xhr()),
        socket: await tried((async () => socket())()),
        own: own && await tried(fetch(own).then(r => { if (!r.ok) throw Error() })),
      }
    }

    const { site, page } = await visit(t, { tampers: true })
    await ready(page)
    const [worker] = page.workers()
    assert.ok(worker, 'no worker is running')
    const blocked = { fetch: 'blocked', post: 'blocked', xhr: 'blocked', socket: 'blocked', own: 'sent' }
    assert.deepEqual(await worker.evaluate(attempts, [other, `${site.url}icon.svg`]), blocked)
    assert.deepEqual(await page.evaluate(attempts, [other, `${site.url}icon.svg`]), blocked)
    assert.deepEqual(arrived, [])

    // Without the policy the same requests do arrive, so the check above means something.
    const plain = await (await browser.newContext()).newPage()
    await plain.goto(`http://${other}/`)
    arrived.length = 0
    await plain.evaluate(attempts, [other, undefined])
    await plain.context().close()
    assert.deepEqual(arrived.filter(url => url !== '/favicon.ico').sort(), ['/fetch', '/post', '/socket', '/xhr'])
  })

  await run('explains files it cannot use, and recovers', async t => {
    const { page } = await visit(t)
    await ready(page)
    const alert = page.getByRole('alert')
    await choose(page, nds([0x50, 0x4b, 3, 4, ...new Uint8Array(500)]))
    await alert.getByText('This is a ZIP file.').waitFor()
    await choose(page, nds(new Uint8Array(4096)))
    await alert.getByText('This file could not be read as a DS game.').waitFor()
    await choose(page, nds(buildRom({ files: [{ path: 'data/empty.bin', bytes: new Uint8Array(8) }] })))
    await alert.getByText('No 3D textures were found').waitFor()
    await choose(page, nds(rom))
    await loaded(page)
    assert.equal((await alert.allTextContents()).join('').trim(), '')
  })

  await run('takes a dropped file and other games', async t => {
    const texels = Uint8Array.from({ length: 32 }, (_, i) => i * 7)
    const palette = paletteBytes(Array.from({ length: 16 }, (_, i) => i * 1057))
    const tex = buildNitro3d('BTX0', [buildTex0({
      textures: [{ name: 'tile', width: 8, height: 8, format: 3, c0: 0, texels }],
      palettes: [{ name: 'guess_a', data: palette }, { name: 'tile', data: palette }],
    })])
    const other = buildRom({ title: 'OTHERGAME', code: 'ZZZE', files: [{ path: 'data/a.nsbtx', bytes: tex }] })
    const { page } = await visit(t)
    await ready(page)
    await drop(page, 'body', [['other.nds', other]])
    await page.getByText('We found 1 texture in this game. Some may be missing').waitFor()
    await page.getByText('OTHERGAME').first().waitFor()
    await ready(page)
    await set(page.getByRole('radio', { name: /^Fast/ }), true)
    await click(create(page))
    const { file, zip } = await save(page)
    assert.equal(file, 'ds-zzze-fast-4x.zip')
    assert.equal(Object.keys(readZip(zip)).length, 1)
    await page.getByText('1 texture has guessed colours.').waitFor()
  })

  await run('cancels, then starts again', async t => {
    const { page } = await visit(t)
    await ready(page)
    await choose(page, nds(rom))
    await loaded(page)
    await ready(page)
    const cancel = page.getByRole('button', { name: 'Cancel' })
    const asksBeforeLeaving = () => page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })))
    // Cancel appears where Create was. A double click or a held key must not press both.
    await click(create(page), { at: 0.7, clickCount: 2 })
    await cancel.waitFor()
    await page.waitForTimeout(100)
    assert.equal(await cancel.isVisible(), true)
    assert.equal(await asksBeforeLeaving(), true)
    await click(cancel)
    await create(page).focus()
    for (let i = 0; i < 4; i++) await page.keyboard.down('Enter')
    await page.keyboard.up('Enter')
    assert.equal(await cancel.isVisible(), true)
    await click(cancel)
    await page.getByText('Cancelled. Nothing was saved.').first().waitFor({ timeout: 2000 })
    assert.equal(await page.getByRole('link', { name: /^Save texture pack/ }).count(), 0)
    assert.equal(await asksBeforeLeaving(), false)
    await click(create(page))
    await page.getByRole('link', { name: /^Save texture pack/ }).waitFor({ timeout: 60_000 })
    assert.equal(await asksBeforeLeaving(), true)
    assertPack((await save(page)).zip, await expect('quality'), ['Mario Circuit', sharedGroup])
    assert.equal(await asksBeforeLeaving(), false)
    await click(page.getByRole('button', { name: 'Clear' }))
    assert.equal(await create(page).isDisabled(), true)
    await page.getByText('Tick at least one course').waitFor()
  })

  /** What the pack of `plain` textures must hold when each gets the look that `lookOf` says. */
  async function assertLooks(zip, plain, lookOf) {
    const files = readZip(zip), before = readZip(plain)
    assert.deepEqual(Object.keys(files).sort(), Object.keys(before).sort())
    for (const { key, wrap, groups } of await texturesOf(rom)) {
      if (!files[key]) continue
      const wanted = applyLook(readPng(key, before[key], false), lookOf(key), { wrap, plants: !groups.includes(sharedGroup) })
      assert.deepEqual(readPng(key, files[key], false).data, wanted.data, `${key} has another look`)
    }
  }
  const look = (page, name) => page.getByRole('radio', { name, exact: true })
  const wholePack = page => page.getByRole('button', { name: 'Use for whole pack' })
  const tag = (page, text) => page.locator('.stage-tag-right').getByText(text, { exact: true }).waitFor()
  async function savedPng(page) {
    const button = page.getByRole('button', { name: 'Save 4× PNG' })
    const [download] = await Promise.all([page.waitForEvent('download'), click(button)])
    return { key: download.suggestedFilename(), png: new Uint8Array(fs.readFileSync(await download.path())) }
  }

  await run('gives the pack a look without upscaling again', async t => {
    const { page } = await visit(t)
    await ready(page)
    assert.equal(await page.getByRole('tab').count(), 0)
    await choose(page, nds(rom))
    await loaded(page)
    await ready(page)
    assert.equal(await page.getByRole('slider', { name: 'Strength' }).isDisabled(), true)
    await click(create(page))
    const plain = await save(page)
    await page.evaluate(() => {
      window.scaled = 0
      const post = Worker.prototype.postMessage
      Worker.prototype.postMessage = function (message, ...rest) { if (message.scale) window.scaled++; return post.call(this, message, ...rest) }
    })
    const tile = page.locator('.tile:has(:checked) canvas')
    const colour = () => tile.evaluate(c => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; return d.reduce((sum, v, i) => sum + (i % 4 < 3 ? v : 0), 0) / d.length })
    const before = await colour()
    await click(look(page, 'Sunny'))
    await tag(page, '4×, Sunny')
    assert.equal(await page.getByRole('slider', { name: 'Detail' }).inputValue(), '100')
    await click(wholePack(page))
    await page.getByText('Sunny is now on the whole pack.').first().waitFor()
    for (let i = 0; i < 40 && await colour() <= before + 1; i++) await page.waitForTimeout(50)
    assert.ok(await colour() > before + 1, 'the sheet did not get lighter')
    await click(create(page))
    const sunny = await save(page)
    assert.equal(sunny.file, 'mario-kart-ds-best-quality-4x-sunny.zip')
    await page.getByText(/^Mario Kart DS, Best quality, Sunny, \d+ textures: /).waitFor()
    assert.equal(await page.evaluate(() => window.scaled), 0)
    await assertLooks(sunny.zip, plain.zip, () => starts.sunny)

    // One texture goes its own way, and comes back.
    const key = await page.locator('.tile:has(:checked)').getAttribute('data-key')
    await click(look(page, 'Evening'))
    await tag(page, '4×, Evening')
    await page.getByText('Has its own look', { exact: true }).waitFor()
    await click(create(page))
    const mixed = await save(page)
    assert.equal(mixed.file, sunny.file)
    await page.getByText('Sunny, 1 texture with its own look').waitFor()
    await assertLooks(mixed.zip, plain.zip, k => (k === key ? starts.evening : starts.sunny))
    await click(look(page, 'Sunny'))
    await tag(page, '4×, Sunny')
    assert.equal(await page.getByText('Has its own look').isVisible(), false)
    await click(look(page, 'No filter'))
    await tag(page, '4×')
    await click(wholePack(page))
    await click(create(page))
    const back = await save(page)
    assert.equal(back.file, plain.file)
    assert.deepEqual(readZip(back.zip), readZip(plain.zip))

    // The same game keeps its looks. Another game starts without.
    await click(look(page, 'Vivid'))
    await tag(page, '4×, Vivid')
    const again = async bytes => {
      await page.evaluate(() => { document.querySelector('#sheet-title').textContent = 'waiting' })
      await choose(page, nds(bytes))
      await page.waitForFunction(() => document.querySelector('#sheet-title').textContent !== 'waiting')
    }
    await again(rom)
    assert.equal(await look(page, 'Vivid').isChecked(), true)
    const other = Buffer.from(rom)
    other.write('ZZZE', 12)
    await again(other)
    assert.equal(await look(page, 'No filter').isChecked(), true)
    assert.equal(await page.getByRole('button', { name: 'Undo whole pack' }).isVisible(), false)
  })

  await run('changes one texture at a time, and never loses a look', async t => {
    const { page } = await visit(t)
    await ready(page)
    await choose(page, nds(rom))
    await loaded(page)
    await ready(page)
    const keys = await page.locator('.tile').evaluateAll(list => list.map(e => e.dataset.key))
    assert.ok(keys.length >= 4)
    const go = key => page.locator(`.tile[data-key="${key}"] input`).evaluate(e => e.click())
    const now = async key => {
      await go(key)
      return page.evaluate(() => `${document.querySelector('[name=look]:checked').value} ${document.querySelector('#look-strength').value}`)
    }
    const all = async () => { const list = []; for (const key of keys.slice(0, 4)) list.push(await now(key)); return list }
    const undo = page.getByRole('button', { name: 'Undo whole pack' })
    const [a, b, c] = keys
    // Picking a look and moving a slider leave the others alone.
    await go(a)
    assert.equal(await wholePack(page).isDisabled(), true)
    await click(look(page, 'Evening'))
    await go(b)
    await click(look(page, 'Vivid'))
    await page.getByRole('slider', { name: 'Strength' }).fill('40')
    assert.deepEqual(await all(), ['evening 100', 'vivid 40', 'none 100', 'none 100'])
    await page.getByText(/, 2 with their own look/).waitFor()
    assert.equal(await page.evaluate(() => dispatchEvent(new Event('beforeunload', { cancelable: true }))), false, 'closing the page would lose the looks without a warning')
    // The whole pack asks first. Cancel and Escape change nothing.
    await go(c)
    await click(look(page, 'Sunny'))
    for (const leave of [() => click(page.getByRole('button', { name: 'Cancel', exact: true })), () => page.keyboard.press('Escape')]) {
      await click(wholePack(page))
      await page.getByRole('heading', { name: 'Use Sunny for the whole pack?' }).waitFor()
      await page.getByText('You gave 2 other textures a look of their own.').waitFor()
      await leave()
      await page.getByRole('heading', { name: 'Use Sunny for the whole pack?' }).waitFor({ state: 'hidden' })
      assert.deepEqual(await all(), ['evening 100', 'vivid 40', 'sunny 100', 'none 100'])
      await go(c)
    }
    await click(wholePack(page))
    assert.equal(await page.evaluate(() => document.activeElement.id), 'keep-looks')
    await click(page.getByRole('button', { name: 'No, keep their looks' }))
    assert.deepEqual(await all(), ['evening 100', 'vivid 40', 'sunny 100', 'sunny 100'])
    await click(undo)
    assert.deepEqual(await all(), ['evening 100', 'vivid 40', 'sunny 100', 'none 100'])
    // Two changes of the whole pack, and some work in between. Undo brings back what was replaced and keeps that work.
    await go(c)
    await click(wholePack(page))
    await click(page.getByRole('button', { name: 'Yes, change them too' }))
    assert.deepEqual(await all(), ['sunny 100', 'sunny 100', 'sunny 100', 'sunny 100'])
    await go(b)
    await click(look(page, 'Evening'))
    await click(wholePack(page))
    assert.deepEqual(await all(), ['evening 100', 'evening 100', 'evening 100', 'evening 100'])
    await click(undo)
    assert.deepEqual(await all(), ['sunny 100', 'evening 100', 'sunny 100', 'sunny 100'])
    await click(undo)
    assert.deepEqual(await all(), ['evening 100', 'evening 100', 'sunny 100', 'none 100'])
    assert.equal(await undo.isVisible(), false)
    // A look with the name of the pack's look is the one of the pack.
    await go(b)
    await page.getByRole('slider', { name: 'Strength' }).fill('30')
    await click(wholePack(page))
    await click(page.getByRole('button', { name: 'No, keep their looks' }))
    await go(c)
    await click(look(page, 'Evening'))
    assert.equal(await now(c), 'evening 30')
    assert.equal(await page.getByText('Has its own look').isVisible(), false)
  })

  await run('makes, changes and deletes own filters', async t => {
    const { page } = await visit(t, { tampers: true }) // It opens the page a second time.
    await ready(page)
    await choose(page, nds(rom))
    await loaded(page)
    await ready(page)
    const keys = await page.locator('.tile').evaluateAll(list => list.map(e => e.dataset.key))
    const [a, b, c] = keys
    const go = key => page.locator(`.tile[data-key="${key}"] input`).evaluate(e => e.click())
    const button = name => page.getByRole('button', { name, exact: true })
    const chosen = () => page.evaluate(() => document.querySelector('[name=look]:checked').parentElement.innerText.trim())
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('nds-texture-studio-filters') ?? '[]').map(f => [f.name, f.base, f.warmth, f.detail]))
    const slider = name => page.getByRole('slider', { name, exact: true })

    // Cancel takes a new filter back, together with the look that the texture had.
    await go(a)
    await click(look(page, 'Evening'))
    await click(button('New filter'))
    assert.equal(await page.evaluate(() => document.activeElement.id), 'filter-name')
    await slider('Warmth').fill('50')
    await tag(page, '4×, My filter')
    await click(button('Cancel'))
    await tag(page, '4×, Evening')
    assert.deepEqual([await chosen(), await stored()], ['Evening', []])

    // A new one starts from the look of the texture and changes this texture only.
    await click(button('New filter'))
    await slider('Warmth').fill('50')
    await slider('Detail').fill('30')
    await page.getByRole('textbox', { name: 'Name' }).fill('Warm <b>road</b>')
    await page.keyboard.press('Enter')
    await tag(page, '4×, Warm <b>road</b>')
    await page.getByText('Warm <b>road</b> is saved in this browser.').first().waitFor()
    assert.deepEqual(await stored(), [['Warm <b>road</b>', 'evening', 50, 30]])
    assert.equal(await page.evaluate(() => document.activeElement.checked), true)
    await go(b)
    assert.equal(await chosen(), 'No filter')

    // Going on to another texture keeps the changes. Other textures with the filter follow, also in the pack.
    await click(look(page, 'Warm <b>road</b>'))
    await click(button('Edit filter'))
    await page.getByText('1 other texture uses this filter and changes too.').waitFor()
    await slider('Warmth').fill('-100')
    await slider('Colour').fill('-100')
    await page.getByRole('textbox', { name: 'Name' }).fill('Ice')
    await go(c)
    assert.deepEqual([await chosen(), await stored()], ['No filter', [['Ice', 'evening', -100, 30]]])
    await go(a)
    assert.equal(await chosen(), 'Ice')
    await tag(page, '4×, Ice')
    await click(wholePack(page))
    await click(create(page))
    const { file, zip } = await save(page)
    assert.match(file, /-4x-ice\.zip$/)
    const files = readZip(zip)
    for (const key of [a, b, c]) {
      const { data } = readPng(key, files[key], false)
      let red = 0, blue = 0
      for (let i = 0; i < data.length; i += 4) if (data[i + 3]) { red += data[i]; blue += data[i + 2] }
      assert.ok(blue > red * 1.2, `${key} is not cold: ${red} ${blue}`)
    }

    // They are there on the next visit.
    const again = await page.context().newPage()
    await again.goto(page.url())
    assert.equal(await again.locator('.look-name', { hasText: 'Ice' }).count(), 1)
    await again.close()

    // Deleting asks first.
    await click(button('Edit filter'))
    await click(button('Delete filter'))
    await page.getByRole('heading', { name: 'Delete Ice?' }).waitFor()
    await click(button('No, keep it'))
    await click(button('Delete filter'))
    await click(button('Yes, delete it'))
    await page.getByText('Ice is deleted.').first().waitFor()
    assert.deepEqual([await chosen(), await stored(), await look(page, 'Ice').count()], ['No filter', [], 0])
    await tag(page, '4×')
  })

  /** A page with a game open, and short ways to use its looks. */
  async function studio(page, wait = ready) {
    await wait(page)
    await choose(page, nds(rom))
    await page.getByRole('heading', { name: 'Mario Kart DS', exact: true }).waitFor()
    await wait(page)
    const keys = await page.locator('.tile').evaluateAll(list => list.map(e => e.dataset.key))
    const go = i => page.locator(`.tile[data-key="${keys[i]}"] input`).evaluate(e => e.click())
    const button = name => page.getByRole('button', { name, exact: true })
    const slide = (id, value) => page.locator(`#${id}`).fill(String(value))
    const now = () => page.evaluate(() => `${document.querySelector('[name=look]:checked')?.parentElement.innerText.trim()} ${document.querySelector('#look-strength').value} ${document.querySelector('#look-detail').value}`)
    const all = async n => { const list = []; for (let i = 0; i < n; i++) { await go(i); list.push(await now()) } return list }
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('nds-texture-studio-filters') ?? '[]').map(f => `${f.name} ${f.warmth} ${f.strength} ${f.detail}`))
    const make = async (name, values) => {
      await click(button('New filter'))
      for (const [part, value] of Object.entries(values)) await slide(`filter-${part}`, value)
      await page.locator('#filter-name').fill(name)
      await click(button('Save filter'))
    }
    const asks = () => page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })))
    return { go, button, slide, now, all, stored, make, asks }
  }

  await run('leaves strength and detail of other textures alone while a filter is edited', async t => {
    const { page } = await visit(t)
    const { go, button, slide, all, stored, make } = await studio(page)
    await go(0)
    await make('X', { warmth: 20, detail: 20 })
    for (const [i, detail, strength] of [[1, 50, 70], [2, 35, 100], [3, 20, 100]]) {
      await go(i)
      await click(look(page, 'X'))
      await slide('look-detail', detail)
      await slide('look-strength', strength)
    }
    const before = ['X 100 20', 'X 70 50', 'X 100 35', 'X 100 20']
    assert.deepEqual(await all(4), before)
    // Cancel at once.
    await go(1)
    await click(button('Edit filter'))
    assert.deepEqual([await page.locator('#filter-detail').inputValue(), await page.locator('#filter-strength').inputValue()], ['50', '70'])
    await click(button('Cancel'))
    assert.deepEqual(await all(4), before)
    // Another slider.
    await go(1)
    await click(button('Edit filter'))
    await slide('filter-warmth', 45)
    await click(button('Save filter'))
    assert.deepEqual(await all(4), before)
    assert.deepEqual(await stored(), ['X 45 100 20'])
    // Detail passes the values of the others on its way.
    await go(0)
    await click(button('Edit filter'))
    for (const v of [30, 35, 40, 50, 65]) await slide('filter-detail', v)
    await click(button('Cancel'))
    assert.deepEqual(await all(4), before)
    await go(0)
    await click(button('Edit filter'))
    for (const v of [30, 35, 40, 50, 65]) await slide('filter-detail', v)
    await click(button('Save filter'))
    assert.deepEqual(await all(4), ['X 100 65', 'X 70 50', 'X 100 35', 'X 100 65'])
    // The pack has other values than this texture.
    await go(1)
    await click(wholePack(page))
    await click(button('No, keep their looks'))
    await go(2)
    await click(button('Edit filter'))
    await slide('filter-warmth', -45)
    await click(button('Cancel'))
    assert.deepEqual(await all(4), ['X 100 65', 'X 70 50', 'X 100 35', 'X 100 65'])
    await go(4)
    assert.equal(await page.locator('#look-detail').inputValue(), '50')
  })

  await run('keeps No filter where it was picked when the filter of the pack is deleted', async t => {
    const { page } = await visit(t)
    const { go, button, all, make } = await studio(page)
    await go(0)
    await make('Y', { warmth: 40 })
    await click(wholePack(page))
    await go(1)
    await click(look(page, 'No filter'))
    await go(0)
    await click(button('Edit filter'))
    await click(button('Delete filter'))
    await page.getByText('The whole pack uses it and goes back to No filter.').waitFor()
    await click(button('Yes, delete it'))
    await click(look(page, 'Evening'))
    await click(wholePack(page))
    // Nothing that can be seen would be lost, so an equal look may follow. A different one is asked about.
    await page.getByText('You gave 1 other texture a look of its own.').waitFor()
    await click(button('No, keep its look'))
    assert.deepEqual((await all(3)).map(s => s.replace(/ \d+ \d+$/, '')), ['Evening', 'No filter', 'Evening'])
  })

  await run('never loses a filter to another tab', async t => {
    const { page } = await visit(t, { tampers: true })
    const one = await studio(page)
    await one.go(0)
    await one.make('X', { warmth: 10 })
    const other = await page.context().newPage()
    await other.goto(page.url())
    const two = await studio(other, p => p.getByRole('status').getByText('Ready', { exact: true }).waitFor())
    await two.go(0)
    await click(look(other, 'X'))
    await click(two.button('Edit filter'))
    await two.slide('filter-warmth', -80)
    await other.locator('#filter-name').fill('X blue')
    // The first tab opens the same filter before the second one saves it, and changes nothing.
    await click(one.button('Edit filter'))
    await click(two.button('Save filter'))
    await one.go(1)
    assert.deepEqual(await two.stored(), ['X blue -80 100 0'])
    await page.waitForFunction(() => [...document.querySelectorAll('.look-name')].some(e => e.innerText.trim() === 'X blue'))
    assert.deepEqual(await one.all(1), ['X blue 100 0'])
    // Now both change it. Both versions stay.
    await click(one.button('Edit filter'))
    await one.slide('filter-warmth', 60)
    await click(two.button('Edit filter'))
    await two.slide('filter-warmth', -20)
    await click(two.button('Save filter'))
    await click(one.button('Save filter'))
    assert.deepEqual((await one.stored()).map(s => s.replace(/^.*? (-?\d+ \d+ \d+)$/, '$1')).sort(), ['-20 100 0', '60 100 0'])
    assert.equal(new Set((await one.stored()).map(s => s.replace(/ -?\d+ \d+ \d+$/, ''))).size, 2)
    assert.equal(await page.locator('.look-name input').count(), 6)

    // The page goes to the background while a filter is changed, and the other tab goes on with it. Cancel leaves that alone.
    const shown = (await one.now()).replace(/ \d+ \d+$/, '')
    await click(one.button('Edit filter'))
    await one.slide('filter-warmth', 5)
    await page.evaluate(() => { dispatchEvent(new Event('pagehide')) })
    await two.go(2)
    await click(look(other, shown))
    await click(two.button('Edit filter'))
    await two.slide('filter-warmth', 95)
    await two.slide('filter-detail', 40)
    await click(two.button('Save filter'))
    await click(one.button('Cancel'))
    assert.equal((await one.stored()).filter(s => s === `${shown} 95 100 40`).length, 1)
    assert.equal(await one.now(), `${shown} 100 40`)

    // A filter that did not change is still the same one, so nothing is asked.
    await two.go(3)
    await two.make('Z', { hue: 30 })
    await page.waitForFunction(() => [...document.querySelectorAll('.look-name')].some(e => e.innerText.trim() === 'Z'))
    await one.go(1)
    await click(look(page, shown))
    await click(wholePack(page))
    await page.getByText(`${shown} is now on the whole pack.`).first().waitFor()
    await other.close()
  })

  await run('keeps an unfinished filter when the page goes away', async t => {
    const { page } = await visit(t)
    const { go, button, slide, stored, now, asks } = await studio(page)
    const leave = () => page.evaluate(() => { dispatchEvent(new Event('pagehide')) })
    await go(0)
    await click(button('New filter'))
    await leave()
    assert.deepEqual(await stored(), []) // Nothing was changed yet.
    await slide('filter-warmth', 30)
    assert.equal(await asks(), true)
    await leave()
    assert.deepEqual(await stored(), ['My filter 30 100 0'])
    await click(button('Cancel'))
    assert.deepEqual([await stored(), await now()], [[], 'No filter 100 0'])
  })

  await run('warns before a filter is lost that the browser does not store', async t => {
    const { page } = await visit(t, { init: () => { Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('no', 'SecurityError') } }) } })
    const { go, button, slide, asks } = await studio(page)
    await go(0)
    await click(button('New filter'))
    await slide('filter-warmth', 30)
    await click(create(page))
    await save(page)
    await page.getByText('This browser does not store My filter. You have it until you close this page.').first().waitFor()
    assert.equal(await asks(), true)
  })

  await run('keeps filters that did not fit into the storage until the page is closed', async t => {
    const { page } = await visit(t)
    const { go, button, slide, stored, make, asks } = await studio(page)
    await page.evaluate(() => { window.realSet = Storage.prototype.setItem })
    const full = on => page.evaluate(on => { Storage.prototype.setItem = on ? () => { throw new DOMException('full', 'QuotaExceededError') } : window.realSet }, on)
    await go(0)
    await make('Old', { warmth: 10 })
    await full(true)
    await click(button('Edit filter'))
    await slide('filter-warmth', 80)
    await click(button('Save filter'))
    await make('New one', { hue: 20 })
    await click(look(page, 'No filter'))
    // Another tab changes something.
    await page.evaluate(() => { dispatchEvent(new StorageEvent('storage', { key: 'nds-texture-studio-filters' })) })
    assert.equal(await look(page, 'New one').count(), 1)
    await click(look(page, 'Old'))
    await click(button('Edit filter'))
    assert.equal(await page.locator('#filter-warmth').inputValue(), '80')
    // As soon as there is room again, they are stored and nothing has to be asked.
    await full(false)
    await page.locator('#filter-name').fill('   ')
    await slide('filter-warmth', 85)
    await click(button('Save filter'))
    assert.deepEqual(await stored(), ['Old 85 100 0'])
    await click(look(page, 'New one'))
    await click(button('Edit filter'))
    await click(button('Delete filter'))
    await click(button('Yes, delete it'))
    await click(create(page))
    await save(page)
    assert.equal(await asks(), false)
  })

  await run('shows the field that gets the focus, also in a low window with many filters', async t => {
    const { page } = await visit(t, { viewport: { width: 1280, height: 720 } })
    const { go, button, make } = await studio(page)
    await page.evaluate(() => { document.documentElement.dataset.layout = 'comparison' })
    await go(0)
    for (let i = 0; i < 6; i++) await make(`WWWWWWWWWWWWWWWWWWWWWW${i}`, {})
    const visible = () => page.evaluate(() => {
      const box = (document.activeElement.closest('.look-name') ?? document.activeElement).getBoundingClientRect()
      return box.top >= document.querySelector('.stage-viewport').getBoundingClientRect().bottom - 1 && box.bottom <= document.querySelector('#dock').getBoundingClientRect().top + 1
    })
    for (const [width, height] of [[1280, 720], [1000, 700]]) {
      await page.setViewportSize({ width, height })
      await page.waitForTimeout(150)
      await click(button('Edit filter'))
      assert.equal(await visible(), true, `the name at ${width}`)
      await click(button('Delete filter'))
      assert.equal(await page.evaluate(() => { const e = document.querySelector('#remove-filter'); return e.scrollWidth > e.clientWidth }), false)
      await click(button('No, keep it'))
      await click(button('Cancel'))
      assert.equal(await visible(), true, `the look at ${width}`)
    }
  })

  await run('does not jump to another look when the strength reaches 0', async t => {
    const { page } = await visit(t)
    await ready(page)
    await choose(page, nds(rom))
    await loaded(page)
    await ready(page)
    await click(look(page, 'Vivid'))
    const strength = page.getByRole('slider', { name: 'Strength' })
    await strength.fill('0')
    await tag(page, '4×')
    assert.deepEqual([await look(page, 'Vivid').isChecked(), await strength.inputValue(), await strength.isDisabled()], [true, '0', false])
    assert.equal(await page.getByText('Has its own look').isVisible(), false)
  })

  await run('uses every texture it still has when they do not all fit into memory', async t => {
    const { page } = await visit(t)
    await ready(page)
    await choose(page, nds(rom))
    await loaded(page)
    await ready(page)
    await click(page.getByRole('button', { name: 'Select all' }))
    // Every finished texture gets so much padding that only half of them fit into the 64 MB.
    const total = Number((await page.locator('#action-summary').innerText()).match(/^\d+/)[0])
    const half = Math.floor(total / 2)
    await page.evaluate(size => {
      window.scaled = 0
      const post = Worker.prototype.postMessage
      Worker.prototype.postMessage = function (message, ...rest) { if (message.scale) window.scaled++; return post.call(this, message, ...rest) }
      const { get } = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data')
      const padded = new WeakMap()
      Object.defineProperty(MessageEvent.prototype, 'data', { get() {
        const data = get.call(this)
        if (!(data?.value?.png instanceof Uint8Array)) return data
        if (!padded.has(this)) {
          const png = new Uint8Array(size)
          png.set(data.value.png)
          padded.set(this, { value: { ...data.value, png } })
        }
        return padded.get(this)
      } })
    }, Math.floor((64 << 20) / (half + 0.5)))
    await click(page.getByRole('radio', { name: 'Fast' })) // Forgets the one that is there already.
    await tag(page, '4×')
    await click(create(page))
    await page.getByRole('link', { name: /^Save texture pack/ }).waitFor()
    assert.equal(await page.evaluate(() => window.scaled), total)
    await page.evaluate(() => { window.scaled = 0 })
    await click(page.getByRole('button', { name: 'Make another pack' }))
    await click(create(page))
    await page.getByRole('link', { name: /^Save texture pack/ }).waitFor()
    assert.equal(await page.evaluate(() => window.scaled), total - half)
  })

  await run('finishes the comparison when a pack works on the same texture', async t => {
    const { page } = await visit(t)
    await ready(page)
    await choose(page, nds(rom))
    await loaded(page)
    await ready(page)
    await click(look(page, 'Sunny'))
    await tag(page, '4×, Sunny')
    // The look of the comparison takes so long that the pack replaces the texture in the meantime.
    await page.evaluate(() => {
      const post = Worker.prototype.postMessage
      let first = true
      Worker.prototype.postMessage = function (message, ...rest) {
        if (!message.dress || !first) return post.call(this, message, ...rest)
        first = false
        setTimeout(() => post.call(this, message, ...rest), 1500)
      }
      document.querySelector('[name=model][value=fast]').click()
      const wait = setInterval(() => {
        const button = document.querySelector('#create-pack')
        if (button.disabled) return
        clearInterval(wait)
        button.click()
      }, 1)
    })
    await save(page)
    await tag(page, '4×, Sunny')
    assert.equal(await page.locator('.stage-tag-right').innerText(), '4×, Sunny')
  })

  await run('shows the last position of a slider on the right texture', async t => {
    const { page } = await visit(t)
    await ready(page)
    await choose(page, nds(rom))
    await loaded(page)
    await ready(page)
    const all = new Map((await texturesOf(rom)).map(t => [t.key, t]))
    await click(page.getByRole('tab', { name: 'Your own image' }))
    const plain = await savedPng(page)
    await click(page.getByRole('tab', { name: 'Look' }))
    await click(look(page, 'Vivid'))
    await click(wholePack(page))
    const move = (to, then) => page.evaluate(([to, then]) => {
      const slider = document.querySelector('#look-strength')
      for (let v = 100; v >= to; v--) {
        slider.value = v
        slider.dispatchEvent(new Event('input', { bubbles: true }))
      }
      if (then) document.querySelector(`.tile:not(:has(:checked)) input`).click()
    }, [to, then])
    await move(35)
    await page.keyboard.press('Tab')
    await click(page.getByRole('tab', { name: 'Your own image' }))
    const made = await savedPng(page)
    assert.equal(made.key, plain.key)
    const { wrap, groups } = all.get(plain.key)
    const plants = !groups.includes(sharedGroup)
    assert.deepEqual(readPng(made.key, made.png, false).data, applyLook(readPng(plain.key, plain.png, false), { name: 'vivid', strength: 35, detail: 0 }, { wrap, plants }).data)
    // The next texture comes while the last position is still being worked on.
    await move(20, true)
    await tag(page, '4×, Vivid')
    const next = await savedPng(page)
    assert.notEqual(next.key, plain.key)
    // An own image never gets a look, also when it arrives at such a moment.
    const { source } = all.get(next.key)
    const own = encodeTexture(next.key, { width: source.width * 2, height: source.height * 2, data: new Uint8Array(source.width * source.height * 16).fill(99) })
    await click(page.getByRole('tab', { name: 'Look' }))
    await move(50)
    await drop(page, 'body', [[next.key, own]])
    await tag(page, 'Yours')
    assert.equal(await page.getByRole('tab', { name: 'Your own image' }).getAttribute('aria-selected'), 'true')
    await page.keyboard.press('Tab')
    await page.getByRole('tab', { name: 'Your own image' }).focus()
    await page.keyboard.press('ArrowLeft')
    await page.getByText('Your images stay as they are.').waitFor()
    assert.equal(await look(page, 'Sunny').isDisabled(), true)
    await click(create(page))
    assert.deepEqual(readPng(next.key, readZip((await save(page)).zip)[next.key], false).data, readPng(next.key, own, false).data)
    await tag(page, 'Yours')
  })

  await run('keeps the settings in this browser', async t => {
    const { page } = await visit(t, { tampers: true }) // It opens the page a second time.
    await ready(page)
    const now = () => page.evaluate(() => {
      const style = getComputedStyle(document.documentElement)
      return { ...document.documentElement.dataset, behind: style.getPropertyValue('--tarmac').trim(), theme: document.querySelector('[name=theme-color]').content, head: style.getPropertyValue('--head').trim() }
    })
    const first = await now()
    assert.deepEqual([first.colour, first.page, first.backdrop, first.size, first.theme], ['red', 'dark', 'match', 'medium', first.head])
    await choose(page, nds(rom))
    await loaded(page)
    await ready(page)
    const width = () => page.locator('.tile canvas').first().evaluate(c => c.getBoundingClientRect().width)
    const usual = await width()
    const group = name => page.getByRole('group', { name })
    await click(group('Texture size').getByRole('radio', { name: 'Large' }))
    await click(page.getByRole('button', { name: 'Settings' }))
    // It hangs from its button and does not leave the window.
    const [panel, button] = await page.evaluate(() => ['#settings', '#open-settings'].map(q => { const { left, right, top, bottom } = document.querySelector(q).getBoundingClientRect(); return { left, right, top, bottom } }))
    assert.ok(panel.top > button.bottom && panel.top < button.bottom + 24 && panel.left < button.left && panel.right > button.right, JSON.stringify([panel, button]))
    await click(look(page, 'Forest'))
    await click(look(page, 'Light').first())
    assert.equal(await width(), usual * 1.5)
    const box = q => page.locator(q).evaluate(e => [e.clientWidth, e.clientHeight])
    const [[side], [, high]] = [await box('.inspector'), await box('.stage-viewport')]
    await click(group('More room for').getByRole('radio', { name: 'Comparison' }))
    assert.ok((await box('.inspector'))[0] > side + 40)
    await click(group('More room for').getByRole('radio', { name: 'Textures' }))
    assert.ok((await box('.inspector'))[0] < side - 40)
    assert.ok((await box('.stage-viewport'))[1] < high - 20)
    assert.equal(await page.getByLabel('Your colour').isVisible(), false)
    await click(look(page, 'Own'))
    await page.getByLabel('Your colour').fill('#ffee00')
    const chosen = await now()
    assert.deepEqual([chosen.colour, chosen.page, chosen.backdrop, chosen.size, chosen.behind, chosen.theme], ['forest', 'light', 'own', 'large', '#ffee00', chosen.head])
    assert.notEqual(chosen.head, first.head)
    const corner = () => page.evaluate(() => [...document.querySelector('.stage-canvas').getContext('2d').getImageData(2, 2, 1, 1).data])
    assert.deepEqual(await corner(), [255, 238, 0, 255])

    // After a reload they are there before the page's own code has run.
    const again = await page.context().newPage()
    await again.route('**/assets/*.js', route => route.abort())
    await again.goto(page.url())
    assert.deepEqual(await again.evaluate(() => [document.documentElement.dataset.colour, getComputedStyle(document.querySelector('.site-header')).backgroundColor, document.documentElement.style.getPropertyValue('--tarmac')]), ['forest', 'rgb(26, 107, 47)', '#ffee00'])
    await again.close()

    await click(page.getByRole('button', { name: 'Reset settings' }))
    assert.deepEqual(await now(), first)
    assert.equal(await look(page, 'Red').isChecked(), true)
    assert.equal(await width(), usual)
    await page.keyboard.press('Escape')
    assert.equal(await page.getByRole('dialog').count(), 0)
  })

  await run('works when the browser stores nothing', async t => {
    const { page } = await visit(t, { init: () => { Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('no', 'SecurityError') } }) } })
    await ready(page)
    await click(page.getByRole('button', { name: 'Settings' }))
    await click(look(page, 'Blue'))
    assert.equal(await page.evaluate(() => document.documentElement.dataset.colour), 'blue')
  })

  await run('takes over older settings and those of other tabs, and closes Settings when the focus leaves it', async t => {
    const { page } = await visit(t, { tampers: true, viewport: { width: 1280, height: 800 } })
    const colour = p => p.evaluate(() => [document.documentElement.dataset.colour, document.documentElement.dataset.page])
    // What the first version stored is stored anew, so that early.js finds the right colours next time.
    await page.evaluate(() => localStorage.setItem('nds-texture-studio', JSON.stringify({ values: { colours: 'green', size: 'large' }, page: { data: { colours: 'green' }, style: {} } })))
    await page.reload()
    assert.deepEqual(await colour(page), ['forest', 'light'])
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('nds-texture-studio')).page.style['--main']), '#1a6b2f')

    const other = await page.context().newPage()
    await other.goto(page.url())
    await click(other.getByRole('button', { name: 'Settings' }))
    await click(look(other, 'Mint'))
    await page.waitForFunction(() => document.documentElement.dataset.colour === 'mint')
    await other.close()

    await page.getByRole('button', { name: 'Settings' }).focus()
    await page.keyboard.press('Enter')
    const open = () => page.evaluate(() => document.querySelector('#settings').matches(':popover-open'))
    assert.equal(await open(), true)
    // The arrow keys must show where they are in every browser.
    await look(page, 'Mint').focus()
    await page.keyboard.press('ArrowRight')
    assert.deepEqual(await colour(page), ['sky', 'light'])
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.swatches label:has(:checked)')).outlineStyle), 'solid')
    await page.getByRole('button', { name: 'Help' }).focus()
    assert.equal(await open(), false)
    assert.equal(await page.evaluate(() => document.activeElement.id), 'open-help')
  })

  await run('keeps Settings open while the keyboard goes through it, also in a narrow window', async t => {
    const { page } = await visit(t, { tampers: true, viewport: { width: 320, height: 640 } })
    const one = await studio(page)
    await one.go(0)
    await one.make('Winter', { warmth: -60 })
    await page.evaluate(() => scrollTo(0, 0))
    await page.getByRole('button', { name: 'Settings' }).focus()
    await page.keyboard.press('Enter')
    const reached = []
    for (let i = 0; i < 12 && reached.at(-1) !== 'copy-filters'; i++) {
      await page.keyboard.press(name === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab')
      await page.waitForTimeout(60)
      assert.equal(await page.evaluate(() => document.querySelector('#settings').matches(':popover-open')), true, `closed after ${reached}`)
      reached.push(await page.evaluate(() => document.activeElement.id || document.activeElement.name || document.activeElement.className))
    }
    assert.equal(reached.at(-1), 'copy-filters', String(reached))
    // A pack that gets ready does not close it either, and gets the focus afterwards.
    await page.evaluate(() => document.querySelector('#create-pack').click())
    await page.getByRole('heading', { name: 'Your texture pack is ready' }).waitFor({ timeout: 60000 })
    assert.deepEqual(await page.evaluate(() => [document.activeElement.id, document.querySelector('#settings').matches(':popover-open')]), ['copy-filters', true])
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.activeElement.id === 'result-heading')
  })

  await run('lets the edges of the comparison be dragged', async t => {
    const { page } = await visit(t, { tampers: true, viewport: { width: 1440, height: 900 } })
    await studio(page)
    const size = () => page.evaluate(() => [document.querySelector('.inspector').offsetWidth, document.querySelector('.stage-viewport').offsetHeight])
    const [side, split] = ['Width of the comparison', 'Height of the comparison'].map(name => page.getByRole('separator', { name }))
    const usual = await size()
    const drag = async (edge, x, y) => {
      const { x: left, y: top, width, height } = await edge.boundingBox()
      await page.mouse.move(left + width / 2, top + height / 2)
      await page.mouse.down()
      await page.mouse.move(left + width / 2 + x / 2, top + height / 2 + y / 2)
      await page.mouse.move(left + width / 2 + x, top + height / 2 + y)
      await page.mouse.up()
    }
    const marked = () => page.evaluate(() => String(getSelection()).trim())
    const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 2, `${what}: ${a}, not ${b}`)
    await drag(side, -150, 0)
    near((await size())[0], usual[0] + 150, 'width')
    const between = (await size())[1]
    await drag(split, 0, -120)
    near((await size())[1], between - 120, 'height')
    assert.equal(await marked(), '')
    // What is chosen in Settings no longer holds, and picking it again brings it back.
    const both = page.getByRole('group', { name: 'More room for' }).getByRole('radio', { name: 'Both' })
    await click(page.getByRole('button', { name: 'Settings' }))
    assert.equal(await both.isChecked(), false)
    const dragged = await size()
    const again = await page.context().newPage()
    await again.setViewportSize({ width: 1440, height: 900 })
    await again.goto(page.url())
    assert.equal(await again.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--side-share').trim()), `${Math.round(dragged[0] / 1.44) / 10}vw`)
    await again.close()
    await click(both)
    assert.deepEqual(await size(), usual)
    await page.keyboard.press('Escape')
    // Keys, a double click, and nothing can be dragged out of the window.
    await side.focus()
    const value = async edge => Number(await edge.getAttribute('aria-valuenow'))
    const before = await value(side)
    await page.keyboard.press('ArrowLeft')
    assert.equal(await value(side), before + 2)
    await split.focus()
    await page.keyboard.press('Home')
    assert.ok((await size())[1] < 200)
    await split.dblclick()
    await side.dblclick()
    assert.deepEqual(await size(), usual)
    await drag(side, -1400, 0)
    await drag(split, 0, 700)
    assert.ok(await page.evaluate(() => document.querySelector('.middle').clientWidth >= 180 && document.documentElement.scrollWidth <= innerWidth))
    await page.setViewportSize({ width: 920, height: 520 })
    assert.ok(await page.evaluate(() => document.querySelector('.middle').clientWidth >= 180 && document.querySelector('#split-edge').getBoundingClientRect().bottom <= document.querySelector('#dock').getBoundingClientRect().top))
  })

  await run('keeps filters in a file and sends them as a link', async t => {
    const { page } = await visit(t, { tampers: true })
    const one = await studio(page)
    await one.go(0)
    await one.make('Winter', { warmth: -60, detail: 20 })
    await one.go(1)
    // This one is still in the editor when Settings opens. It must not be left out.
    await click(page.getByRole('button', { name: 'New filter' }))
    await page.getByLabel('Name', { exact: true }).fill("Neon (it's)")
    await one.slide('filter-hue', 90)
    await one.slide('filter-tint', 40)
    await click(one.button('Settings'))
    await page.getByText('2 filters, only in this browser.').waitFor()
    const [file] = await Promise.all([page.waitForEvent('download'), click(one.button('Save file'))])
    assert.equal(file.suggestedFilename(), 'nds-texture-studio-filters.json')
    const backup = await fs.promises.readFile(await file.path(), 'utf8')
    const saved = await one.stored()
    assert.equal(saved.length, 2)
    assert.equal(JSON.parse(backup).filters.length, 2)
    await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text } } }) })
    await click(one.button('Copy link').last())
    await page.getByRole('button', { name: 'Copied' }).waitFor()
    const link = await page.evaluate(() => window.copied)
    // The link on this device: nothing is new, so nothing is asked and it can stay a bookmark.
    const same = await page.context().newPage()
    await same.goto(link)
    await same.getByRole('status').getByText('Ready', { exact: true }).waitFor()
    assert.equal(await same.getByRole('dialog').count(), 0)
    assert.equal(same.url(), link)
    await same.close()

    // Another device.
    const far = await page.context().browser().newContext()
    t.after(() => far.close())
    const other = await far.newPage()
    await other.goto(link)
    await other.getByRole('heading', { name: 'Add 2 filters?' }).waitFor()
    await other.getByText("Neon (it's)").waitFor()
    await other.getByRole('button', { name: 'Cancel' }).click()
    await other.waitForFunction(() => !location.hash)
    const there = await studio(other, p => p.getByRole('status').getByText('Ready', { exact: true }).waitFor())
    assert.deepEqual(await there.stored(), [])
    await there.go(0)
    await there.make('Winter', { warmth: 15 })
    await other.evaluate(hash => { location.hash = hash }, new URL(link).hash)
    await click(there.button('Add them'))
    assert.deepEqual(await there.stored(), ['Winter 15 100 0', 'Winter 2 -60 100 20', saved[1]])
    await click(look(other, 'Winter 2'))
    assert.equal(await there.now(), 'Winter 2 100 20')

    // The same link again brings nothing, although one of its filters got a number. A cut link says so.
    await other.evaluate(hash => { location.hash = hash }, new URL(link).hash)
    await other.waitForTimeout(200)
    assert.equal(await other.getByRole('dialog').count(), 0)
    await other.evaluate(() => { location.hash = '#filters=Fresh~none~100~9~0~0~0~0~0~ffffff~100~0;Cut~none~10' })
    await other.getByText('1 more could not be read.').waitFor()
    await other.getByRole('button', { name: 'Cancel' }).click()

    // Without a clipboard the link is in the address bar, but the visitor is not asked about their own filters.
    await other.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) } }) })
    await click(there.button('Copy link').first())
    await other.getByRole('alert').getByText('The link is in the address bar now').waitFor()
    assert.match(other.url(), /#filters=Winter%202|#filters=Winter/)

    // The file brings nothing new, except the settings if they differ.
    const input = other.getByLabel('A file with filters and settings')
    const give = text => input.setInputFiles({ name: 'mine.json', mimeType: 'application/json', buffer: Buffer.from(text) })
    const changed = JSON.parse(backup)
    changed.filters[0].hue = 77
    changed.settings.colour = 'mint'
    await give(JSON.stringify(changed))
    await other.getByRole('heading', { name: 'Add Winter 3?' }).waitFor()
    await other.getByRole('checkbox', { name: 'Also use the page settings in this file' }).check()
    await other.locator('#confirm-add-filters').click()
    assert.equal(await other.evaluate(() => document.documentElement.dataset.colour), 'mint')
    assert.equal((await there.stored()).filter(f => f.startsWith('Winter')).length, 3)
    await give('{"some":"thing"}')
    await other.getByRole('alert').getByText('mine.json was not saved by this page.').waitFor()

    // A pack that gets ready behind the question is announced in it, and gets the focus afterwards.
    await other.evaluate(() => { location.hash = '#filters=Later~none~100~7~0~0~0~0~0~ffffff~100~0' })
    await other.getByRole('heading', { name: 'Add Later?' }).waitFor()
    await other.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Create texture pack').click())
    await other.getByText('Your texture pack is ready. Close this window to save it.').waitFor({ timeout: 60000 })
    await other.getByRole('button', { name: 'Cancel' }).click()
    await other.waitForFunction(() => document.activeElement.id === 'result-heading')
    await other.evaluate(() => { location.hash = '#filters=Last~none~100~8~0~0~0~0~0~ffffff~100~0' })
    await other.getByRole('heading', { name: 'Add Last?' }).waitFor()
    assert.equal(await other.locator('#add-filters-status').textContent(), '')
    // A link that is known already does not disturb the open question.
    await other.evaluate(() => { location.hash = '#filters=Fresh~none~100~15~0~0~0~0~0~ffffff~100~0' })
    await other.getByRole('heading', { name: 'Add Fresh?' }).waitFor()
    await other.evaluate(hash => { location.hash = hash }, new URL(link).hash)
    await other.waitForTimeout(200)
    await other.getByRole('button', { name: 'Add it' }).click()
    assert.ok((await there.stored()).some(f => f.startsWith('Fresh')))
  })

  await run('fills the sheet without gaps that could be used, in the order of the arrow keys', async t => {
    const { page } = await visit(t, { viewport: { width: 1440, height: 900 } })
    await ready(page)
    await choose(page, nds(rom))
    await loaded(page)
    await ready(page)
    const seen = await page.evaluate(() => {
      const { clientHeight: preview } = document.querySelector('.stage-viewport')
      const { scrollHeight, clientHeight } = document.querySelector('.inspector')
      return { preview, scrolls: scrollHeight > clientHeight }
    })
    assert.ok(seen.preview >= 420 && !seen.scrolls, JSON.stringify(seen))
    const boxes = () => page.locator('.tile').evaluateAll(list => list.map(e => { const { left, top, right, bottom } = e.getBoundingClientRect(); return { left, top, right, bottom } }))
    for (const width of [1440, 1000]) {
      await page.setViewportSize({ width, height: 900 })
      await page.waitForTimeout(200)
      const list = await boxes()
      assert.ok(list.length > 3)
      list.forEach((a, i) => list.slice(0, i).forEach(b => {
        assert.ok(a.left >= b.right || b.left >= a.right || a.top >= b.bottom || b.top >= a.bottom, 'two textures overlap')
        assert.ok(a.top > b.top || (a.top === b.top && a.left > b.left), 'the order jumps')
      }))
    }
    // In a small window, all of them stand in one line.
    await page.setViewportSize({ width: 720, height: 450 })
    await page.waitForTimeout(200)
    const line = await boxes()
    assert.ok(line.every((b, i) => !i || b.left >= line[i - 1].right) && new Set(line.map(b => Math.round(b.bottom))).size === 1, 'the line is not straight')
    // With text twice as large, every slider can still be used.
    for (const width of [1440, 1000, 390]) {
      await page.setViewportSize({ width, height: 800 })
      await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
      for (const [open, count] of [['New filter', 2], ['Cancel', 8]]) {
        const [scrolls, ...sliders] = await page.evaluate(() => [document.documentElement.scrollWidth > innerWidth, ...[...document.querySelectorAll('.look-slider input')].map(e => e.clientWidth).filter(w => w)])
        assert.ok(!scrolls && sliders.length === count && sliders.every(w => w >= 60), `${width}: ${[scrolls, ...sliders]}`)
        await click(page.getByRole('button', { name: open, exact: true }))
      }
    }
  })

  await run('keeps the cups closed and says what is in them', async t => {
    const { page } = await visit(t)
    await ready(page)
    await choose(page, nds(rom))
    await loaded(page)
    assert.equal(await page.getByRole('button', { expanded: true }).count(), 0)
    assert.equal(await course(page, 'Mario Circuit').count(), 0)
    const star = page.getByRole('button', { name: /^Star Cup/ })
    assert.match(await star.innerText(), /^Star Cup\s+1 of 1$/)
    // With a second course in the cup, it names the one that is chosen.
    const renamed = Buffer.from(rom)
    const at = renamed.indexOf('mansion_course')
    assert.ok(at > 0 && renamed.indexOf('mansion_course', at + 1) < 0)
    renamed.write('airship_course', at)
    await choose(page, nds(renamed))
    await page.getByRole('button', { name: /^Mushroom Cup/ }).waitFor({ state: 'detached' })
    assert.match(await star.innerText(), /^Star Cup\s+1 of 2\s+Mario Circuit$/)
    await click(star)
    assert.match(await star.innerText(), /^Star Cup\s+1 of 2$/)
    await choose(page, nds(rom))
    const all = page.getByRole('checkbox', { name: 'All of Mushroom Cup' })
    await set(all, true)
    await openCup(page, 'Mushroom Cup')
    assert.equal(await course(page, "Luigi's Mansion").isChecked(), true)
    await set(course(page, "Luigi's Mansion"), false)
    assert.equal(await all.isChecked(), false)
    // A click on the name shows the textures and leaves the pack as it is.
    await click(page.getByRole('button', { name: /^Luigi's Mansion/ }))
    await page.getByRole('heading', { name: "Luigi's Mansion", exact: true }).waitFor()
    assert.equal(await course(page, "Luigi's Mansion").isChecked(), false)
    await click(page.getByRole('button', { name: 'Help' }))
    await page.getByRole('heading', { name: 'Which emulator do I need?' }).waitFor()
    const box = await page.getByRole('dialog').boundingBox()
    await page.getByRole('dialog').dispatchEvent('pointerdown', { clientX: box.x + 5, clientY: box.y + 5 })
    await page.getByRole('dialog').dispatchEvent('click', { clientX: box.x + 5, clientY: box.y + 5, detail: 1 })
    assert.equal(await page.getByRole('heading', { name: 'Which emulator do I need?' }).count(), 1)
    await page.keyboard.press('Escape')
    assert.equal(await page.getByRole('heading', { name: 'Which emulator do I need?' }).count(), 0)
  })

  await run('puts own images into the pack instead of scaled ones', async t => {
    const { page, goOffline } = await visit(t)
    await ready(page)
    await goOffline()
    await drop(page, 'body', [['early.png', new Uint8Array(40)]])
    await page.getByRole('alert').getByText('Choose your .nds file first.').waitFor()
    await choose(page, nds(rom))
    await loaded(page)
    await ready(page)
    const all = await texturesOf(rom)
    const paint = (t, scale, seed) => {
      const [width, height] = [t.source.width * scale, t.source.height * scale]
      return encodeTexture(t.key, { width, height, data: Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 255 : (i * 5 + seed) % 256) })
    }
    const shown = await page.locator('.tile').evaluateAll(list => list.map(e => e.dataset.key))
    const target = all.find(t => t.key === shown[1])
    const elsewhere = all.find(t => t.groups.includes("Luigi's Mansion") && !t.groups.some(g => g === 'Mario Circuit' || g === sharedGroup))
    assert.ok(target && elsewhere)
    const summary = page.locator('#action-summary')

    // A wrong size is refused and changes nothing.
    await drop(page, `.tile[data-key="${target.key}"]`, [['mine.png', paint({ key: target.key, source: { width: target.source.width, height: target.source.height } }, 2, 0).slice(0, 60)]])
    await page.getByRole('alert').getByText('mine.png was not added.').waitFor()
    assert.doesNotMatch(await summary.innerText(), /yours/)

    // Dropped on a texture, any name will do.
    const mine = paint(target, 2, 1)
    await drop(page, `.tile[data-key="${target.key}"]`, [['mine.png', mine]])
    await page.getByText('Yours', { exact: true }).waitFor()
    await page.getByText('1 image added.').first().waitFor()
    assert.equal((await page.getByRole('alert').allTextContents()).join('').trim(), '')
    assert.match(await summary.innerText(), /1 of them yours/)
    assert.equal(await page.locator('.tile.is-own').count(), 1)

    // Two quick drops both count, and an image of a course that is not selected goes in too.
    const other = paint(elsewhere, 4, 2)
    const third = all.find(t => t.key === shown[0])
    await drop(page, 'body', [[elsewhere.key, other]])
    await drop(page, '#course-list', [[third.key, paint(third, 8, 3)], ['stray.png', other]])
    await page.getByRole('alert').getByText('The name stray.png does not match').waitFor()
    await page.getByText('3 of them yours').waitFor()

    // The fingerprint in a name counts, not the place where the file lands. A second click takes an error away.
    await click(page.getByRole('button', { name: 'Close message' }))
    assert.equal(await page.getByRole('button', { name: 'Close message' }).count(), 0)
    const again = paint(target, 4, 9)
    await drop(page, `.tile[data-key="${third.key}"]`, [[target.key, again]])
    await page.getByText(`Your image, ${target.source.width * 4} × ${target.source.height * 4}, goes`).waitFor()
    assert.equal(await page.locator('.tile:has(:checked)').getAttribute('data-key'), target.key)
    assert.equal(await page.getByRole('alert').count(), 0)
    await page.getByRole('heading', { name: 'Your images', exact: true }).waitFor()
    assert.equal(await page.locator('.tile').count(), 3)

    // One is taken out again.
    await click(page.locator(`.tile[data-key="${third.key}"]`))
    await click(page.getByRole('button', { name: 'Remove PNG' }))
    await page.getByText('2 of them yours').waitFor()
    await ready(page)

    await click(create(page))
    const files = readZip((await save(page)).zip)
    const scaled = await expect('quality')
    const wanted = all.filter(t => t.key === elsewhere.key || t.groups.some(g => g === 'Mario Circuit' || g === sharedGroup)).map(t => t.key)
    assert.deepEqual(Object.keys(files).sort(), wanted.sort())
    assert.deepEqual(readPng(target.key, files[target.key], false), readPng(target.key, again, false))
    assert.deepEqual(readPng(elsewhere.key, files[elsewhere.key], false), readPng(elsewhere.key, other, false))
    assert.equal(readPng(third.key, files[third.key], false).width, scaled.get(third.key).width)
    await page.getByText('2 images of yours').waitFor()

    // Own images stay with the game when it is opened again. They can all be taken out at once.
    await choose(page, nds(rom))
    await page.getByText('2 of them yours').waitFor()
    await click(page.getByRole('button', { name: /^Your images/ }))
    await click(page.getByRole('button', { name: 'Remove all' }))
    await page.getByText('2 images of yours removed.').first().waitFor()
    assert.equal(await page.locator('.is-own').count(), 0)

    // Several files at once, without dragging.
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click(page.getByRole('button', { name: 'Add PNGs or a pack' }))])
    assert.equal(chooser.isMultiple(), true)
    await chooser.setFiles([[target.key, mine], [elsewhere.key, other]].map(([name, buffer]) => ({ name, mimeType: 'image/png', buffer: Buffer.from(buffer) })))
    await page.getByText('2 images added.').first().waitFor()

    // Other pictures are explained and do not touch the game.
    await drop(page, 'body', [['photo.jpg', new Uint8Array(9000)]])
    await page.getByRole('alert').getByText('photo.jpg is not a PNG.').waitFor()
    assert.match(await summary.innerText(), /2 of them yours/)

    // What the page saves finds its way back by its name.
    await click(page.locator('.tile').first())
    const [download] = await Promise.all([page.waitForEvent('download'), click(page.getByRole('button', { name: 'Save original PNG' }))])
    const original = all.find(t => t.key === download.suggestedFilename())
    assert.deepEqual(readPng(original.key, new Uint8Array(fs.readFileSync(await download.path())), true).data, new Uint8Array(original.source.data))
  })

  if (name === 'chromium') await run('opens a dropped folder', async t => {
    const { page, context } = await visit(t)
    await ready(page)
    await choose(page, nds(rom))
    await loaded(page)
    const all = await texturesOf(rom)
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-'))
    t.after(() => fs.rmSync(folder, { recursive: true }))
    fs.mkdirSync(path.join(folder, 'pack', 'inner'), { recursive: true })
    for (const [at, t] of [['pack', all[0]], ['pack/inner', all[1]]]) {
      const [width, height] = [t.source.width * 2, t.source.height * 2]
      fs.writeFileSync(path.join(folder, at, t.key), encodeTexture(t.key, { width, height, data: new Uint8Array(width * height * 4).fill(200) }))
    }
    const cdp = await context.newCDPSession(page)
    const data = { items: [], files: [path.join(folder, 'pack')], dragOperationsMask: 1 }
    for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, x: 300, y: 400, data })
    await page.getByText('2 images added.').first().waitFor()
    assert.equal(await page.locator('.tile.is-own').count(), 2)
  })

  await run('keeps an unsaved pack and asks before own images are lost', async t => {
    const { page } = await visit(t)
    await ready(page)
    await choose(page, nds(rom))
    await loaded(page)
    await ready(page)
    const asks = () => page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true })))
    await click(create(page))
    const heading = page.getByRole('heading', { name: 'Your texture pack is ready' })
    await heading.waitFor({ timeout: 60_000 })
    await openCup(page, 'Mushroom Cup')
    await set(course(page, "Luigi's Mansion"), true)
    await set(page.getByRole('radio', { name: /^Fast/ }), true)
    // The finished pack is still there, and says that it is an older one. Another game file does not change that.
    const earlier = page.getByRole('heading', { name: 'Your earlier pack is not saved yet' })
    assert.equal(await earlier.isVisible(), true)
    assert.equal(await create(page).isVisible(), true)
    await choose(page, nds(rom))
    await page.getByText(/^Mario Kart DS loaded/).waitFor()
    assert.equal(await earlier.isVisible(), true)
    const warning = page.getByText('Your earlier pack is not saved. A new one replaces it.')
    assert.equal(await warning.isVisible(), true)
    const old = await save(page)
    await page.getByRole('heading', { name: 'Your earlier pack', exact: true }).waitFor()
    assert.equal(await earlier.count() + await warning.count() + await page.getByText('so save it first').count(), 0)
    assert.equal(old.file, 'mario-kart-ds-best-quality-4x.zip')
    assertPack(old.zip, await expect('quality'), ['Mario Circuit', sharedGroup])
    assert.equal(await asks(), false)
    await openCup(page, 'Star Cup')
    await set(course(page, 'Mario Circuit'), false)
    await set(course(page, 'Mario Circuit'), true)
    assert.equal(await earlier.count() + await heading.count(), 0)

    const target = (await texturesOf(rom)).find(t => t.groups.includes('Mario Circuit'))
    const [width, height] = [target.source.width * 2, target.source.height * 2]
    await drop(page, 'body', [[target.key, encodeTexture(target.key, { width, height, data: new Uint8Array(width * height * 4).fill(90) })]])
    await page.getByText('1 of them yours').waitFor()
    assert.equal(await asks(), true)
    await click(create(page))
    await heading.waitFor({ timeout: 60_000 })
    // Opening a course shows its textures, not the finished pack above them.
    await page.setViewportSize({ width: 1000, height: 600 })
    await click(page.getByRole('button', { name: /^Mushroom Cup/ }))
    await click(page.getByRole('button', { name: /^Luigi's Mansion/ }))
    const near = () => page.evaluate(() => document.querySelector('.tile').getBoundingClientRect().top < innerHeight / 2)
    assert.ok(await near())
    // Also for the course that is already open.
    await page.locator('#middle').evaluate(el => { el.scrollTop = 0 })
    assert.equal(await near(), false)
    await click(page.getByRole('button', { name: /^Luigi's Mansion/ }))
    assert.ok(await near())
    await save(page)
    assert.equal(await asks(), false)

    // Without the last own image, the page goes back to its course and keeps the texture.
    await click(page.getByRole('button', { name: /^Mario Circuit/ }))
    await click(page.locator(`.tile[data-key="${target.key}"]`))
    await click(page.getByRole('button', { name: /^Your images/ }))
    await click(page.getByRole('button', { name: 'Remove PNG' }))
    await page.getByRole('heading', { name: 'Mario Circuit', exact: true }).waitFor()
    assert.equal(await page.locator('.tile:has(:checked)').getAttribute('data-key'), target.key)
  })

  await run('says in Help that the pack is ready', async t => {
    const { page } = await visit(t)
    await ready(page)
    await choose(page, nds(rom))
    await loaded(page)
    await click(create(page))
    await click(page.getByRole('button', { name: 'Help' }))
    await page.getByRole('dialog').getByRole('status').getByText('Your texture pack is ready.').waitFor({ timeout: 60_000 })
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.activeElement?.id === 'result-heading')
  })

  await run('fits small and low windows', async t => {
    const { page } = await visit(t, { viewport: { width: 900, height: 481 } })
    await ready(page)
    // The promise about the file is readable without scrolling, and an error does not cover the slider.
    // Verdana stands for the widest fonts a visitor's system may use.
    for (const font of ['', 'Verdana, "DejaVu Sans"']) {
      await page.evaluate(font => {
        const sheet = new CSSStyleSheet()
        if (font) sheet.replaceSync(`* { font-family: ${font} !important }`)
        document.adoptedStyleSheets = [sheet]
      }, font)
      for (const [width, height] of [[900, 481], [1024, 500], [900, 561], [1280, 640], [900, 660], [1280, 720], [1100, 741], [1100, 801]]) {
        await page.setViewportSize({ width, height })
        assert.ok(await page.evaluate(() => { const e = document.querySelector('#intro'); return e.scrollHeight <= e.clientHeight + 1 }), `the sign is cut at ${width} × ${height} ${font}`)
      }
    }
    await page.evaluate(() => { document.adoptedStyleSheets = [] })
    await page.setViewportSize({ width: 900, height: 481 })
    await choose(page, nds([0x50, 0x4b, 3, 4, ...new Uint8Array(500)]))
    await page.getByRole('alert').getByText('This is a ZIP file.').waitFor()
    assert.ok(await page.evaluate(() => document.querySelector('.stage-bar').getBoundingClientRect().bottom <= document.querySelector('#dock').getBoundingClientRect().top + 1))
    await choose(page, nds(rom))
    await loaded(page)
    // On a phone, a click on a course brings its textures into view.
    await page.setViewportSize({ width: 375, height: 667 })
    await openCup(page, 'Mushroom Cup')
    await click(page.getByRole('button', { name: /^Luigi's Mansion/ }))
    assert.ok(await page.evaluate(() => {
      const tile = document.querySelector('.tile').getBoundingClientRect()
      return tile.top >= 0 && tile.bottom <= document.querySelector('#dock').getBoundingClientRect().top
    }), 'the textures are not in view')
  })

  await run('works at phone width and with the keyboard', async t => {
    const { page } = await visit(t, { viewport: { width: 360, height: 740 } })
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    await ready(page)
    assert.ok(await overflow() <= 0)
    await choose(page, nds(rom))
    await loaded(page)
    await page.getByRole('status').getByText(/^Mario Kart DS loaded\. \d+ textures selected\.$/).waitFor()
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Mario Kart DS')
    // In a low window the bar is part of the page, after everything else.
    await page.setViewportSize({ width: 360, height: 470 })
    const order = await page.evaluate(() => ['#course-list', '#tiles', '#stage', '#action-bar'].map(q => document.querySelector(q).getBoundingClientRect().top))
    assert.deepEqual(order, order.toSorted((a, b) => a - b))
    await page.setViewportSize({ width: 360, height: 500 })
    await page.getByRole('button', { name: 'Select all' }).focus()
    for (let i = 0, course = 0; course < 3; i++) {
      assert.ok(i < 20, 'the Tab key does not reach the courses')
      await page.keyboard.press(name === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab') // On a Mac, plain Tab skips checkboxes there.
      const { type, visible } = await page.evaluate(async () => {
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const bar = document.querySelector('#action-bar').getBoundingClientRect(), { type } = document.activeElement
        return { type, visible: document.activeElement.getBoundingClientRect().bottom <= bar.top }
      })
      if (type !== 'checkbox') continue
      course++
      assert.ok(visible, 'the bar covers the focused course')
    }
    const scrolled = await page.evaluate(() => { scrollTo(0, 100); document.querySelector('[value=quality]').focus({ preventScroll: true }); return scrollY })
    assert.equal(scrolled, 100)
    await page.keyboard.press('ArrowRight')
    assert.equal(await page.getByRole('radio', { name: /^Fast/ }).isChecked(), true)
    assert.equal(await page.evaluate(() => scrollY), 100, 'choosing a model scrolls the page')
    await page.setViewportSize({ width: 360, height: 740 })
    assert.ok(await overflow() <= 0)
    const thumbs = page.getByRole('radio', { name: /, 8 × 8$/ })
    assert.ok(await thumbs.count() > 1)
    await thumbs.first().focus()
    await page.keyboard.press('ArrowRight')
    assert.equal(await thumbs.nth(1).isChecked(), true)
    const slider = page.getByRole('slider', { name: 'Compare original and upscaled' })
    const before = await slider.inputValue()
    await slider.focus()
    await page.keyboard.press('ArrowRight')
    assert.notEqual(await slider.inputValue(), before)
    await create(page).focus()
    await page.keyboard.press('Enter')
    await page.getByRole('heading', { name: 'Your texture pack is ready' }).waitFor({ timeout: 60_000 })
    assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Your texture pack is ready')
    assert.ok(await overflow() <= 0)
  })
})
