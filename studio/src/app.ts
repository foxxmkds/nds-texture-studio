import { demoTexture } from './demo.ts'
import { loadAssets, readGame, readOwn, Scaler, WorkerError, type Assets, type Choice } from './engine.ts'
import { FilterEditor } from './filter-editor.ts'
import { filterName, filtersKey, loadFilters, plainFilter, sameFilter, storeFilter, storeNew } from './filters.ts'
import { hasTint, identical, isPlain, lookTitle, sameLook, startOf, starts, tint, type BaseLook, type Filter, type Look } from './look.ts'
import { LookPanel } from './look-panel.ts'
import { courses, sharedGroup } from './mkds.ts'
import type { OwnFile, OwnTexture } from './own.ts'
import { encodeTexture, makeKey, maxOwn, MiB, residentBudget, type Pack } from './pack.ts'
import { Rail } from './rail.ts'
import { SettingsWindow } from './settings-window.ts'
import { drags, type Values } from './settings.ts'
import { Edge } from './edge.ts'
import { backupFor, filtersInLink, linkFor, newOnes, readBackup, type Brought } from './share.ts'
import { Sheet } from './sheet.ts'
import { Stage, drawPixels } from './stage.ts'
import type { RomTexture } from './textures.ts'
import type { Dress, Game } from './worker.ts'

const MAX_ROM_BYTES = 512 * 1024 * 1024
const MAX_MADE_BYTES = 64 * MiB
const MAX_SKIPPED_ROWS = 200
const OWN_GROUP = 'Your images'
const ALL_GROUP = 'All textures'

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id)
  if (!el) throw Error(`Missing element #${id}.`)
  return el as T
}

const introEl = byId<HTMLElement>('intro')
const dropZoneEl = byId<HTMLElement>('drop-zone')
const romInput = byId<HTMLInputElement>('rom-input')
const gameTitleEl = byId<HTMLElement>('game-title')
const chooseAnotherBtn = byId<HTMLButtonElement>('choose-another')
const alertEl = byId<HTMLElement>('alert')
const statusEl = byId<HTMLElement>('status')
const announcerEl = byId<HTMLElement>('announcer')
const retryBtn = byId<HTMLButtonElement>('retry')

const stage = new Stage(byId<HTMLElement>('stage'))
const captionMain = byId<HTMLElement>('stage-caption-main')
const captionSize = byId<HTMLElement>('stage-caption-size')
const captionGuess = byId<HTMLElement>('stage-caption-guess')
const captionLook = byId<HTMLElement>('stage-caption-look')

const middleEl = byId<HTMLElement>('middle')
const sheetEl = middleEl.querySelector<HTMLElement>('.sheet')!
const sheetTitleEl = byId<HTMLElement>('sheet-title')
const sheetCountEl = byId<HTMLElement>('sheet-count')

const coursesPanelEl = byId<HTMLElement>('courses-panel')
const otherGameNoteEl = byId<HTMLElement>('other-game-note')
const selectAllBtn = byId<HTMLButtonElement>('select-all')
const clearAllBtn = byId<HTMLButtonElement>('clear-all')
const ownRowEl = byId<HTMLElement>('own-row')
const viewOwnBtn = byId<HTMLButtonElement>('view-own')
const ownCountEl = byId<HTMLElement>('own-count')

const toolsEl = byId<HTMLElement>('tools')
const lookTab = byId<HTMLButtonElement>('look-tab')
const ownTab = byId<HTMLButtonElement>('own-tab')
const lookEl = byId<HTMLElement>('look')
const ownEl = byId<HTMLElement>('own')
const ownTextEl = byId<HTMLElement>('own-text')
const ownInput = byId<HTMLInputElement>('own-input')
const chooseOwnBtn = byId<HTMLButtonElement>('choose-own')
const removeOwnBtn = byId<HTMLButtonElement>('remove-own')
const saveOriginalBtn = byId<HTMLButtonElement>('save-original')
const saveScaledBtn = byId<HTMLButtonElement>('save-scaled')
const ownManyInput = byId<HTMLInputElement>('own-many-input')
const addManyBtn = byId<HTMLButtonElement>('add-many')
const removeAllOwnBtn = byId<HTMLButtonElement>('remove-all-own')
const helpEl = byId<HTMLDialogElement>('help')
const settingsEl = byId<HTMLElement>('settings')
const addFiltersEl = byId<HTMLDialogElement>('add-filters')
const wholePackEl = byId<HTMLDialogElement>('whole-pack')
const removeFilterEl = byId<HTMLDialogElement>('remove-filter')
const lookFieldsEl = lookEl.querySelector<HTMLElement>('.look-fields')!
const alertRowEl = byId<HTMLElement>('alert-row')
const dropHintEl = byId<HTMLElement>('drop-hint')
const railTitleEl = byId<HTMLElement>('rail-title')
const railHintEl = byId<HTMLElement>('rail-hint')

const modelFieldset = byId<HTMLFieldSetElement>('model-fieldset')
const dockEl = byId<HTMLElement>('dock')
const actionBarEl = byId<HTMLElement>('action-bar')
const actionIdleEl = byId<HTMLElement>('action-idle')
const actionNoteEl = byId<HTMLElement>('action-note')
const actionSummaryEl = byId<HTMLElement>('action-summary')
const createPackBtn = byId<HTMLButtonElement>('create-pack')
const actionWorkingEl = byId<HTMLElement>('action-working')
const progressLabelEl = byId<HTMLElement>('pack-progress-label')
const progressEl = byId<HTMLProgressElement>('pack-progress')
const cancelPackBtn = byId<HTMLButtonElement>('cancel-pack')

const resultEl = byId<HTMLElement>('result')
const resultHeadingEl = byId<HTMLElement>('result-heading')
const savePackLink = byId<HTMLAnchorElement>('save-pack')
const anotherPackBtn = byId<HTMLButtonElement>('another-pack')
const resultSummaryEl = byId<HTMLElement>('result-summary')
const resultOldEl = byId<HTMLElement>('result-old')
const resultLargeEl = byId<HTMLElement>('result-large')
const resultGuessedEl = byId<HTMLElement>('result-guessed')
const resultSkippedEl = byId<HTMLDetailsElement>('result-skipped')
const resultSkippedSummaryEl = byId<HTMLElement>('result-skipped-summary')
const resultSkippedListEl = byId<HTMLElement>('result-skipped-list')
const dropOverlayEl = byId<HTMLElement>('drop-overlay')
const dropOverlayTextEl = byId<HTMLElement>('drop-overlay-text')

let assets: Assets | null = null
let scaler: Scaler | null = null
let choice: Choice = 'quality'
let game: Game | null = null
let viewed = ''
let current: RomTexture | null = null
let packing = false
let loadingAssets = false
let reading = false
let readAbort: AbortController | null = null
let readSeq = 0
let previewAbort: AbortController | null = null
let previewSeq = 0
let packAbort: AbortController | null = null
let resultUrl: string | null = null
let note = ''
/** Own images that wait to be read, and the promise of the drop that is being read. */
const ownDrops: OwnFile[][] = []
let readingOwn: Promise<void> | null = null
let openingDrops = 0
/** Own images that are not in a saved pack yet. */
let ownUnsaved = false
/** Looks were changed after the last saved pack. */
let looksUnsaved = false
/** The finished pack with own images that waits to be saved. */
let resultHasOwn = false
/** Something was changed since the finished pack was made. */
let resultOld = false
/** Own images read so far. */
let readCount = 0
/** The course that was on the sheet before the visitor's own images. */
let viewedBefore = ''
/** Where the focus was when a message appeared. */
let alertFrom: Element | null = null
let unsaved = false
let failedPreview: RomTexture | null = null
let alertAbout: 'file' | 'preview' | 'pack' = 'file'
/** The look of every texture that has none of its own in `looks`. */
let packLook: Look = starts.none
const looks = new Map<string, Look>()
/** What each change of the whole pack replaced, the latest one last. */
const replaced: { pack: Look; looks: ReadonlyMap<string, Look> }[] = []
/** The current texture with its look, as the stage shows it. */
let dressed: { plain: Uint8Array<ArrayBuffer>; look: Look; png: Uint8Array<ArrayBuffer> } | null = null
let tintTimer = 0
let tintKey = ''
/** The visitor's own filters, as they are stored in this browser. */
let filters = loadFilters()
type Looks = { pack: Look; looks: ReadonlyMap<string, Look>; replaced: { pack: Look; looks: ReadonlyMap<string, Look> }[] }
/** The filter in the editor. */
let editing: {
  filter: Filter
  /** The filter as it was when the editor opened. `before` is null for a new one. */
  base: Filter
  before: Filter | null
  /** What this page knows to be stored, and whether that comes from this editor. */
  stored: Filter | null
  drafted: boolean
  /** The texture in the comparison. */
  key: string
  /** All looks when the editor opened. Every step is worked out from `start`, so none leaves traces. Cancel goes back to `saved`. */
  start: Looks
  saved: Looks
  moved: Set<'strength' | 'detail'>
  touched: boolean
} | null = null
/** Filters that this browser did not store, by id, with the version that it has instead. */
const unstored = new Map<string, Filter | null>()
/** Another tab changed the filters while a pack was made or a filter was in the editor. */
let filtersStale = false

/** Textures scaled with the current model, without a look. The oldest ones leave when they take too much memory. */
const made = new Map<string, Uint8Array<ArrayBuffer>>()
let madeBytes = 0
const own = new Map<string, OwnTexture>()

const rail = new Rail(byId<HTMLElement>('course-list'), {
  change(ticked) {
    selectionChanged() // First, because it can change what stands above the textures.
    if (ticked) viewGroup(ticked)
    clearFileAlert()
  },
  view(group) {
    clearFileAlert()
    viewGroup(group)
    showSheetPlace()
  },
})
const sheet = new Sheet(byId<HTMLElement>('tiles'), {
  image: key => own.get(key)?.png ?? made.get(key),
  isOwn: key => own.has(key),
  tint: (pixels, texture) => tint(pixels, lookOf(texture), hasPlants(texture)),
  pick(texture) {
    clearFileAlert()
    showTexture(texture)
  },
  again(texture) {
    if (failedPreview === texture && current === texture) void scaleCurrent()
  },
})

const lookPanel = new LookPanel(lookEl, {
  start(name) {
    if (name === packLook.name) return packLook
    const filter = filters.find(f => f.id === name)
    return filter ? startOf(filter) : starts[name as BaseLook]
  },
  change: changeLook,
  usePack() {
    if (packing || !current) return
    const look = lookOf(current)
    const others = [...looks].filter(([key, other]) => key !== current!.key && !own.has(key) && !sameLook(other, look)).length
    if (!others) return changePack(false)
    const name = lookTitle(look)
    byId('whole-pack-heading').textContent = `Use ${name} for the whole pack?`
    byId('whole-pack-text').textContent = others === 1
      ? `You gave 1 other texture a look of its own. Should it change to ${name} as well?`
      : `You gave ${others} other textures a look of their own. Should they change to ${name} as well?`
    byId('keep-looks').textContent = others === 1 ? 'No, keep its look' : 'No, keep their looks'
    byId('replace-looks').textContent = others === 1 ? 'Yes, change it too' : 'Yes, change them too'
    wholePackEl.showModal()
  },
  undoPack() {
    const last = packing ? undefined : replaced.pop()
    if (!last) return
    packLook = last.pack
    // What was picked since then stays.
    for (const [key, look] of last.looks) if (!looks.has(key)) looks.set(key, look)
    packChanged('The change to the whole pack is undone.')
  },
  newFilter() {
    if (packing || !current) return
    const { key } = current
    const look = lookOf(current)
    const saved = allLooks()
    // It starts as a copy of what the texture looks like now.
    const from = look.filter
      ? { ...look.filter, strength: look.strength }
      : { ...plainFilter, base: look.name as BaseLook, baseStrength: look.strength }
    const filter = { ...from, id: newId(), name: filterName('', filters), detail: look.detail }
    changeLook(startOf(filter))
    editing = { filter, base: filter, before: null, stored: null, drafted: false, key, start: allLooks(), saved, moved: new Set(), touched: false }
    openEditor()
  },
  editFilter() {
    const filter = !packing && current && lookOf(current).filter
    if (!filter) return
    const start = allLooks()
    editing = { filter, base: filter, before: filter, stored: unstored.has(filter.id) ? unstored.get(filter.id)! : filter, drafted: false, key: current!.key, start, saved: start, moved: new Set(), touched: false }
    openEditor()
  },
  copyFilter() {
    const filter = current && lookOf(current).filter
    if (filter) void copyLink(byId('copy-filter'), [filter])
  },
})
lookPanel.setFilters(filters)

const newId = () => `own-${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 4).toString(36)}`

const editor = new FilterEditor(byId<HTMLFormElement>('filter-editor'), {
  change(change) {
    if (!editing) return
    editing.filter = { ...editing.filter, ...change }
    for (const part of ['strength', 'detail'] as const) if (part in change) editing.moved.add(part)
    applyFilter()
    showEditor()
  },
  done: () => finishEditing(true),
  cancel: () => cancelEditing(true),
  remove() {
    if (!editing?.before) return
    const { id, name } = editing.filter
    const users = usersOf(id).length
    byId('remove-filter-heading').textContent = `Delete ${name}?`
    byId('remove-filter-text').textContent = packLook.name === id
      ? 'The whole pack uses it and goes back to No filter.'
      : `${plural(users, 'texture')} ${users === 1 ? 'uses' : 'use'} it and ${users === 1 ? 'goes' : 'go'} back to No filter.`
    removeFilterEl.showModal()
  },
})

function openEditor() {
  if (!editing) return
  lookFieldsEl.hidden = true
  showEditor()
  editor.open(editing.filter.name, editing.before !== null)
  guardLeaving()
}

/** The sliders for strength and detail show the texture in the comparison, which can have its own values. */
function showEditor() {
  if (!editing || !current) return
  const { strength, detail } = lookOf(current)
  editor.show({ ...editing.filter, strength, detail }, editorNote())
}

function closeEditor(focus: boolean) {
  editing = null
  editor.close()
  removeFilterEl.close()
  lookFieldsEl.hidden = false
  if (filtersStale) syncFilters()
  updateLook()
  guardLeaving()
  if (focus) lookPanel.focus()
}

function cancelEditing(focus = false) {
  if (!editing) return
  const { filter, before, stored, drafted, saved } = editing
  // A part of the work may have been stored when the page went to the background.
  if (stored && drafted) {
    const now = loadFilters().find(f => f.id === filter.id)
    if (now && sameFilter(now, stored)) storeFilter(filter.id, before?.id === filter.id ? before : null)
    else filtersStale = true // Another tab went on with it.
  }
  const users = usersOf(filter.id)
  putLooks(saved)
  if (filter !== before) {
    lookChanged()
    redraw(users)
  }
  closeEditor(focus)
}

/** Stores the filter in the editor. If another tab has changed it in the meantime, both versions stay. */
function keepFilter(): boolean {
  if (!editing) return false
  const { stored } = editing
  let { id } = editing.filter
  const others = loadFilters()
  const theirs = stored && others.find(f => f.id === id)
  let name = filterName(editor.name.trim() || editing.base.name, filters)
  if (theirs && !sameFilter(theirs, stored)) {
    id = newId()
    if (theirs.name === name) name = filterName('', [...filters, ...others])
    filtersStale = true
  }
  if (name !== editing.filter.name || id !== editing.filter.id) {
    editing.filter = { ...editing.filter, name, id }
    applyFilter()
  }
  const done = storeFilter(id, editing.filter)
  if (done) {
    editing.stored = editing.filter
    editing.drafted = true
  }
  return done
}

const isTouched = () => editing !== null && (editing.touched || editor.name.trim() !== editing.base.name)

/** Keeps the filter in the editor. This also happens by itself when the visitor goes on to something else. Returns a warning if it is not stored. */
function finishEditing(asked = false): string {
  if (!editing) return ''
  // Nothing was changed, so there is nothing to keep. What another tab may have stored stays as well.
  if (!isTouched() && (editing.before || !asked)) {
    cancelEditing(asked)
    return ''
  }
  const done = keepFilter()
  const { filter, stored } = editing
  if (done) unstored.delete(filter.id)
  else unstored.set(filter.id, stored)
  filters = filters.some(f => f.id === filter.id) ? filters.map(f => (f.id === filter.id ? filter : f)) : [...filters, filter]
  lookPanel.setFilters(filters)
  closeEditor(asked)
  note = done ? `${filter.name} is saved in this browser.` : `This browser does not store ${filter.name}. You have it until you close this page.`
  announce(note)
  updateActionBar()
  return done ? '' : note
}

const usersOf = (id: string) => (game?.textures ?? []).filter(t => !own.has(t.key) && lookOf(t).name === id)

function editorNote(): string {
  if (!editing?.before) return ''
  const { key, filter } = editing
  if (packLook.name === filter.id) return 'The whole pack uses this filter and changes too.'
  const others = usersOf(filter.id).filter(t => t.key !== key).length
  return others ? `${plural(others, 'other texture')} ${others === 1 ? 'uses' : 'use'} this filter and ${others === 1 ? 'changes' : 'change'} too.` : ''
}

const allLooks = (): Looks => ({ pack: packLook, looks: new Map(looks), replaced: replaced.map(step => ({ ...step })) })

/** Puts looks in place, each one as `by` gives it back. `key` is the texture it belongs to. Undo has some that belong to none. */
function putLooks(from: Looks, by: (look: Look, key?: string) => Look = look => look) {
  packLook = by(from.pack, '')
  looks.clear()
  for (const [key, look] of from.looks) looks.set(key, by(look, key))
  replaced.splice(0, replaced.length, ...from.replaced.map(step => ({
    pack: by(step.pack),
    looks: new Map([...step.looks].map(([key, look]) => [key, by(look)])),
  })))
}

/** Every look with the filter follows, also the ones that Undo would bring back. Strength and detail stay where a texture has its own. */
function applyFilter() {
  if (!editing) return
  const { filter, base, start, moved } = editing
  const shown = start.looks.has(editing.key) ? editing.key : ''
  editing.touched = true
  putLooks(start, (look, key) => {
    if (look.name !== base.id) return look
    const next = { ...look, name: filter.id, filter }
    for (const part of moved) if (key === shown || look[part] === base[part]) next[part] = filter[part]
    return next
  })
  updateLook()
  lookChanged()
  clearTimeout(tintTimer)
  if (tintKey) sheet.refresh(tintKey)
  tintKey = ''
  tintTimer = window.setTimeout(() => redraw(usersOf(filter.id)), 120)
}

function redraw(textures: RomTexture[]) {
  for (const { key } of textures) sheet.refresh(key)
}

function removeFilter() {
  if (!editing) return
  const { filter: { id, name }, before } = editing
  const users = usersOf(id)
  const own = [...looks].filter(([, look]) => look.name === id).map(([key]) => key)
  putLooks(allLooks(), look => (look.name === id ? starts.none : look))
  // They follow the pack again if it has no filter either. A texture for which No filter was picked keeps that.
  if (identical(packLook, starts.none)) for (const key of own) looks.delete(key)
  storeFilter(id, null)
  unstored.delete(id)
  filters = filters.filter(f => f.id !== id && f.id !== before?.id)
  lookPanel.setFilters(filters)
  closeEditor(true)
  lookChanged()
  redraw(users)
  note = `${name} is deleted.`
  announce(note)
  updateActionBar()
}

/** Takes over what another tab has done to the filters. */
function syncFilters() {
  filtersStale = packing || editing !== null
  if (filtersStale) return
  const before = new Map(filters.map(f => [f.id, f]))
  // What the browser did not store is only here, so this version counts.
  const now = loadFilters().map(f => {
    const old = before.get(f.id)
    return old && (unstored.has(f.id) || sameFilter(old, f)) ? old : f
  })
  // A filter that is gone stays here as long as something uses it.
  const used = new Set([packLook, ...looks.values(), ...replaced.flatMap(step => [step.pack, ...step.looks.values()])].map(look => look.name))
  filters = [...now, ...filters.filter(({ id }) => (used.has(id) || unstored.has(id)) && !now.some(f => f.id === id))]
  lookPanel.setFilters(filters)
  const changed = new Map(now.filter(f => used.has(f.id) && before.has(f.id) && before.get(f.id) !== f).map(f => [f.id, f]))
  if (changed.size) {
    putLooks(allLooks(), look => {
      const filter = changed.get(look.name)
      if (!filter) return look
      const next = { ...look, filter }
      for (const part of ['strength', 'detail'] as const) if (look[part] === look.filter?.[part]) next[part] = filter[part]
      return next
    })
    lookChanged()
    for (const id of changed.keys()) redraw(usersOf(id))
    note = changed.size === 1 ? `${[...changed.values()][0].name} was changed in another tab.` : 'Some of your filters were changed in another tab.'
    announce(note)
    updateActionBar()
  }
  updateLook()
}

const lookOf = ({ key }: RomTexture) => looks.get(key) ?? packLook
/** Yoshi, Luigi and green shells are as green as grass, but they are not. */
const hasPlants = ({ groups }: RomTexture) => !groups.includes(sharedGroup)
const dressOf = (texture: RomTexture): Dress | undefined => {
  const look = lookOf(texture)
  return isPlain(look) ? undefined : { look, plants: hasPlants(texture) }
}

/** Picking a look or moving a slider only ever changes the texture in the comparison. */
function changeLook(look: Look) {
  if (packing || !current) return
  const { key } = current
  const before = lookOf(current)
  if (identical(look, packLook)) looks.delete(key)
  else looks.set(key, look)
  updateLook()
  if (sameLook(before, look)) return
  lookChanged()
  // The sheet shows colours only. Many small steps of a slider become one.
  clearTimeout(tintTimer)
  if (tintKey && tintKey !== key) sheet.refresh(tintKey)
  tintKey = key
  tintTimer = window.setTimeout(() => {
    tintKey = ''
    sheet.refresh(key)
  }, before.name === look.name ? 120 : 0)
}

function lookChanged() {
  looksUnsaved = true
  selectionChanged()
  guardLeaving()
  if (!previewAbort) void scaleCurrent() // Otherwise it is being upscaled and gets its look afterwards.
}

/** Gives the whole pack the look of the current texture. Other textures keep a look of their own, unless `all` of them change. */
function changePack(all: boolean) {
  if (packing || !current) return
  const { key } = current
  const look = lookOf(current)
  const gone = new Map(all ? looks : [...looks].filter(([k]) => k === key))
  replaced.push({ pack: packLook, looks: gone })
  for (const k of gone.keys()) looks.delete(k)
  packLook = look
  packChanged(`${lookTitle(look)} is now on the whole pack.`)
}

function packChanged(message: string) {
  updateLook()
  lookChanged()
  sheet.refreshScaled()
  note = message
  announce(message)
  updateActionBar()
}

const withOwnLook = (list: RomTexture[]) => list.filter(t => looks.has(t.key) && !own.has(t.key) && !sameLook(looks.get(t.key)!, packLook)).length

function updateLook() {
  if (!current) return
  const mine = own.has(current.key)
  const look = lookOf(current)
  lookPanel.show({ texture: current, look, plants: hasPlants(current), asPack: sameLook(look, packLook), canUndo: replaced.length > 0, mine, disabled: packing })
  captionLook.hidden = mine || sameLook(look, packLook)
}

function showTab(tab: HTMLButtonElement) {
  if (tab === ownTab) finishEditing()
  for (const [button, panel] of [[lookTab, lookEl], [ownTab, ownEl]] as const) {
    button.setAttribute('aria-selected', String(button === tab))
    button.tabIndex = button === tab ? 0 : -1
    panel.hidden = button !== tab
  }
}

const memoryAdvice =
  'The browser stopped the upscaler, probably because memory ran out. Close other tabs, choose fewer courses or use Fast.'
const plural = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`
const isAbort = (err: unknown) => err instanceof Error && err.name === 'AbortError'

function formatTime(ms: number): string {
  const secs = ms / 1000
  if (secs < 100) {
    const tens = Math.max(10, Math.ceil(secs / 10) * 10)
    if (tens < 100) return `about ${tens} seconds`
  }
  const mins = Math.round(secs / 60)
  return `about ${mins} ${mins === 1 ? 'minute' : 'minutes'}`
}

function formatBytes(bytes: number): string {
  if (bytes >= 1_000_000) {
    const mb = bytes / 1_000_000
    return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`
  }
  return `${Math.max(1, Math.round(bytes / 1000))} KB`
}

const lookSlug = (look: Look) =>
  lookTitle(look).normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'my-filter'

function packFilename(g: Game, model: Choice, look: Look): string {
  const suffix = `${model === 'quality' ? 'best-quality' : 'fast'}-4x${hasTint(look) ? `-${lookSlug(look)}` : ''}`
  if (g.mkds) return `mario-kart-ds-${suffix}.zip`
  const code = g.code.toLowerCase().replace(/[^a-z0-9]/g, '') || 'game'
  return `ds-${code}-${suffix}.zip`
}

function beforeUnload(e: BeforeUnloadEvent) {
  e.preventDefault()
  e.returnValue = ''
}

/** Asks before the page is left while something would be lost: a running pack, an unsaved pack, own images. */
function guardLeaving() {
  if (packing || unsaved || ownUnsaved || (looksUnsaved && looks.size) || editing || unstored.size) window.addEventListener('beforeunload', beforeUnload)
  else window.removeEventListener('beforeunload', beforeUnload)
}

function showAlert(message: string, about: typeof alertAbout = 'file') {
  if (message && !alertRowEl.contains(document.activeElement)) alertFrom = document.activeElement
  alertRowEl.hidden = !message
  alertEl.textContent = message.replaceAll(' × ', '\u00a0×\u00a0')
  alertAbout = about
  if (!message) return
  tellDialog(message)
  alertRowEl.scrollIntoView({ block: 'nearest' })
}

/** A message about a file has done its job when the visitor goes on. */
function clearFileAlert() {
  if (alertAbout === 'file') showAlert('')
}

/** While one of these is open, nothing outside it can be read or heard. */
const dialogs = [addFiltersEl, wholePackEl, removeFilterEl, helpEl]
const openDialog = () => dialogs.find(dialog => dialog.open)
const packReady = 'Your texture pack is ready. Close this window to save it.'
/** The finished pack gets the focus when Settings closes. */
let resultWaits = false
const dialogStatus = (dialog: HTMLDialogElement) => dialog.querySelector<HTMLElement>('.help-status')!
function tellDialog(message: string) {
  const dialog = openDialog()
  if (dialog) dialogStatus(dialog).textContent = message
}

/** Files are being read: a game, own images, or a folder that is still being opened. */
function updateReading() {
  const message = readAbort || (openingDrops && !game) ? 'Reading the file.' : readingOwn || openingDrops ? `Reading your images${readCount ? `, ${readCount} done` : ''}.` : ''
  if (Boolean(message) !== reading) announce(message)
  reading = Boolean(message)
  document.body.classList.toggle('is-reading', reading)
  dropHintEl.textContent = message || 'or drop it anywhere on this page'
  updateActionBar()
}

/** In low windows the bar is an ordinary part of the page. */
const barCovers = () => getComputedStyle(dockEl).position === 'sticky'

function setStatus(message: string) {
  statusEl.textContent = message
  statusEl.classList.toggle('is-ready', assets !== null)
}

/** For screen readers only. The page shows the same things in other ways. */
function announce(message: string) {
  announcerEl.textContent = message
}

/** Everything the pack will hold: the ticked courses and all of the visitor's own images. */
function selectedTextures(): RomTexture[] {
  if (!game) return []
  return game.textures.filter(t => own.has(t.key) || t.groups.some(g => rail.selected.has(g)))
}

function updateActionBar() {
  // A new pack is only offered next to a finished one when something has changed.
  actionIdleEl.hidden = packing || (resultUrl !== null && !resultOld && !reading)
  // The panel that says so can be out of sight.
  const text = [note, unsaved && resultOld ? 'Your earlier pack is not saved. A new one replaces it.' : ''].filter(Boolean).join(' ')
  actionNoteEl.textContent = text
  actionNoteEl.hidden = !text
  const selection = selectedTextures()
  createPackBtn.disabled = !scaler || packing || reading || !selection.length
  if (reading) {
    actionSummaryEl.textContent = dropHintEl.textContent
    return
  }
  if (!selection.length) {
    actionSummaryEl.textContent = !game ? '' : game.mkds ? 'Tick at least one course' : `Tick ${ALL_GROUP} to make a pack`
    return
  }
  const toScale = selection.filter(t => !own.has(t.key) && !made.has(t.key))
  const parts = [plural(selection.length, 'texture')]
  if (own.size) parts.push(`${own.size} of them yours`)
  if (hasTint(packLook)) parts.push(lookTitle(packLook))
  else if (packLook.detail) parts.push('more detail')
  const special = withOwnLook(selection)
  if (special) parts.push(`${special} with ${special === 1 ? 'its' : 'their'} own look`)
  const est = toScale.length ? scaler?.estimate(toScale) : undefined
  if (est !== undefined) parts.push(formatTime(est))
  actionSummaryEl.textContent = parts.join(', ')
}

/** The pack would now be a different one. */
function selectionChanged() {
  note = ''
  outdateResult()
  updateActionBar()
}

function setControlsDisabled(disabled: boolean) {
  chooseAnotherBtn.disabled = disabled
  romInput.disabled = disabled
  selectAllBtn.disabled = disabled
  clearAllBtn.disabled = disabled
  modelFieldset.disabled = disabled
  rail.setDisabled(disabled)
  chooseOwnBtn.disabled = disabled
  removeOwnBtn.disabled = disabled
  removeAllOwnBtn.disabled = disabled
  addManyBtn.disabled = disabled
  updateLook()
}

/** The finished pack stays until it is saved, but another one can be started. */
function outdateResult() {
  if (!unsaved) return dismissResult()
  resultOld = true
  resultHeadingEl.textContent = 'Your earlier pack is not saved yet'
  resultOldEl.textContent = 'Later changes are not in it. A new pack replaces it, so save it first if you want to keep it.'
  resultOldEl.hidden = false
  anotherPackBtn.hidden = true
  resultEl.classList.add('is-old')
}

function dismissResult() {
  if (resultUrl) URL.revokeObjectURL(resultUrl)
  resultUrl = null
  savePackLink.removeAttribute('href')
  const before = sheetEl.getBoundingClientRect().top
  resultEl.hidden = true
  middleEl.scrollTop += sheetEl.getBoundingClientRect().top - before // The textures stay where they are.
  unsaved = resultOld = false
  resultHeadingEl.textContent = 'Your texture pack is ready'
  resultOldEl.hidden = true
  anotherPackBtn.hidden = false
  resultEl.classList.remove('is-old')
  guardLeaving()
}

function showTexture(texture: RomTexture) {
  if (texture.key !== current?.key) finishEditing()
  current = texture
  const { width, height } = texture.source
  captionMain.textContent = texture.name
  captionSize.textContent = `${width} × ${height}`
  captionGuess.hidden = texture.pairing !== 'name'
  updateLook()
  stage.setOriginal(texture, scaler ? 'scaling' : loadingAssets ? 'waiting' : 'failed')
  void scaleCurrent()
}

/** What the visitor can do with the current texture. */
function updateOwn() {
  if (!current) return
  const mine = own.get(current.key)
  const { width, height } = current.source
  ownTextEl.textContent = mine
    ? `Your image, ${mine.width} × ${mine.height}, goes into the pack.`
    : `Drop a PNG on the texture, for example ${width * 4} × ${height * 4}.`
  removeOwnBtn.hidden = !mine
  chooseOwnBtn.textContent = mine ? 'Replace PNG' : 'Choose a PNG'
  const image = mine?.png ?? made.get(current.key)
  saveScaledBtn.disabled = !image
  saveScaledBtn.textContent = mine ? 'Save your PNG' : 'Save 4× PNG'
}

function previewWorked() {
  failedPreview = null
  if (alertAbout === 'preview') showAlert('')
}

function keep(key: string, png: Uint8Array<ArrayBuffer>) {
  madeBytes += png.length - (made.get(key)?.length ?? 0)
  made.delete(key)
  made.set(key, png)
  for (const [oldest, { length }] of made) {
    if (madeBytes <= MAX_MADE_BYTES) break
    if (oldest === key || oldest === current?.key) continue
    made.delete(oldest)
    madeBytes -= length
  }
}

/** With another model or game, all of them are wrong. */
function forgetMade() {
  made.clear()
  madeBytes = 0
  dressed = null
}

/** The divider stops in the middle of what the sign leaves free. */
function startSplit(): number {
  const sign = introEl.getBoundingClientRect()
  const beside = getComputedStyle(introEl).position === 'absolute' ? sign.right / innerWidth : 0
  return (1 + beside) / 2
}

/** The upscaled texture with its look, as it goes into the pack. */
async function finish(texture: RomTexture, plain: Uint8Array<ArrayBuffer>, by: Scaler): Promise<Uint8Array<ArrayBuffer>> {
  const dress = dressOf(texture)
  if (!dress) return plain
  const { look } = dress
  if (dressed?.plain === plain && sameLook(dressed.look, look)) return dressed.png
  const png = await by.dress(texture, plain, dress, { first: true })
  if (texture === current) dressed = { plain, look, png }
  return png
}

/** A slider can move faster than the look is made. Then only its last position follows. */
let finishing = false
let finishAgain = false

/** Shows the upscaled texture with its look. Returns false if something else came first. */
async function showFinished(texture: RomTexture, by: Scaler): Promise<boolean> {
  if (finishing) {
    finishAgain = true
    return false
  }
  finishing = true
  try {
    const plain = made.get(texture.key)
    if (!plain) return false
    const look = lookOf(texture)
    const png = await finish(texture, plain, by)
    // A pack may have made the same texture again in the meantime. Only another model makes this one wrong.
    if (texture !== current || own.has(texture.key) || by !== scaler || !made.has(texture.key)) return false
    return await stage.setUpscaled(png, hasTint(look) ? `4×, ${lookTitle(look)}` : '4×')
  } finally {
    finishing = false
    const again = finishAgain && !previewAbort // A texture that is being upscaled comes here by itself.
    finishAgain = false
    if (again) void scaleCurrent()
  }
}

async function scaleCurrent() {
  previewAbort?.abort()
  previewAbort = null
  const texture = current
  const activeScaler = scaler
  const seq = ++previewSeq
  updateOwn()
  if (!texture) return
  const mine = own.get(texture.key)
  if (mine) {
    if (await stage.setUpscaled(mine.png, 'Yours')) previewWorked()
    return
  }
  if (!activeScaler) return
  const controller = new AbortController()
  try {
    const fresh = !made.has(texture.key)
    if (fresh) {
      previewAbort = controller
      stage.setPending('scaling')
      const png = await activeScaler.scale(texture, { first: true, signal: controller.signal })
      if (seq !== previewSeq || controller.signal.aborted || scaler !== activeScaler) return
      previewAbort = null
      keep(texture.key, png)
      sheet.refresh(texture.key)
      updateOwn()
    }
    if (await showFinished(texture, activeScaler)) previewWorked()
    if (!fresh) return
    if (!game) stage.reveal(startSplit())
    if (!packing) updateActionBar()
  } catch (err) {
    if (seq !== previewSeq || controller.signal.aborted || isAbort(err)) return
    stage.setPending('failed')
    failedPreview = texture
    if (err instanceof WorkerError) showAlert(memoryAdvice, 'preview')
    else {
      console.error(err)
      const msg = err instanceof Error && err.message ? err.message : 'Something went wrong.'
      showAlert(`The preview could not be scaled. ${msg}`, 'preview')
    }
  } finally {
    if (previewAbort === controller) previewAbort = null
  }
}

function texturesOf(group: string): RomTexture[] {
  if (!game) return []
  return game.textures.filter(t => (group === OWN_GROUP ? own.has(t.key) : t.groups.includes(group)))
}

/** Puts the textures of a course on the sheet, and one of them on the stage. */
function viewGroup(group: string, texture?: RomTexture) {
  if (group === viewed) return
  if (group === OWN_GROUP) viewedBefore = viewed
  viewed = group
  const list = texturesOf(group)
  const next = texture ?? (current && list.includes(current) ? current : largestTexture(list))
  if (next && next !== current) showTexture(next)
  showSheet()
}

/** In small windows the sheet is further down the page. */
function showSheetPlace() {
  if (getComputedStyle(middleEl).overflowY !== 'visible') return passResult()
  sheetTitleEl.focus({ preventScroll: true })
  sheetTitleEl.scrollIntoView({ block: 'start' })
}

function showSheet() {
  const list = texturesOf(viewed)
  sheetTitleEl.textContent = viewed
  sheetCountEl.textContent = viewed === OWN_GROUP ? `${plural(list.length, 'texture')}, always in your pack` : plural(list.length, 'texture')
  removeAllOwnBtn.hidden = viewed !== OWN_GROUP
  sheet.show(list, current?.key)
  rail.setViewed(viewed)
  ownRowEl.classList.toggle('is-viewed', viewed === OWN_GROUP)
  viewOwnBtn.setAttribute('aria-current', String(viewed === OWN_GROUP))
  passResult()
}

/** Scrolls the textures into view when a finished pack stands above them. */
function passResult() {
  middleEl.scrollTop += sheetEl.getBoundingClientRect().top - middleEl.getBoundingClientRect().top
}

function largestTexture(list: RomTexture[]): RomTexture | undefined {
  const area = ({ source }: RomTexture) => source.width * source.height
  return list.reduce<RomTexture | undefined>((best, t) => (best && area(best) >= area(t) ? best : t), undefined)
}

function applyGame(loaded: Game) {
  const warning = finishEditing()
  outdateResult()
  note = warning
  forgetMade()
  wholePackEl.close()
  // The same game again keeps its looks. Another one starts without.
  if (!game || game.code !== loaded.code || game.title !== loaded.title) {
    packLook = starts.none
    looks.clear()
    replaced.length = 0
    looksUnsaved = false
  }
  // A key is the fingerprint of the original, so an own image still fits when the new game has that texture.
  const keys = new Set(loaded.textures.map(t => t.key))
  const lost = [...own.keys()].filter(key => !keys.has(key))
  for (const key of lost) own.delete(key)
  if (lost.length) note = `${warning && `${warning} `}${plural(lost.length, 'image')} of yours did not fit this game and ${lost.length === 1 ? 'was' : 'were'} removed.`
  if (!own.size) ownUnsaved = false
  guardLeaving()
  game = loaded

  const hadFocus = document.activeElement === romInput || document.activeElement === document.body
  document.body.classList.remove('is-start')
  romInput.tabIndex = -1
  romInput.setAttribute('aria-hidden', 'true') // "Change file" stands in for it.
  coursesPanelEl.hidden = false
  railHintEl.hidden = !loaded.mkds
  middleEl.hidden = false
  toolsEl.hidden = false
  actionBarEl.hidden = false
  stage.setCover(false)
  gameTitleEl.textContent = loaded.mkds ? 'Mario Kart DS' : loaded.title.trim() || loaded.code || 'Nintendo DS game'
  railTitleEl.textContent = loaded.mkds ? 'Courses' : 'Textures'
  otherGameNoteEl.hidden = loaded.mkds
  otherGameNoteEl.textContent = loaded.mkds
    ? ''
    : `We found ${plural(loaded.textures.length, 'texture')} in this game. Some may be missing, because Mario Kart DS is the only game that is fully tested.`

  const order = loaded.mkds ? [sharedGroup, ...courses.flatMap(c => c.courses)] : [ALL_GROUP]
  const counts = new Map(order.map(name => [name, texturesOf(name).length] as const).filter(([, count]) => count > 0))
  const names = [...counts.keys()].filter(name => name !== sharedGroup)
  const first = names.includes('Mario Circuit') ? 'Mario Circuit' : names[0] ?? sharedGroup
  rail.build(counts, [sharedGroup, first].filter(name => counts.has(name)))
  updateOwnRow()

  const initial = largestTexture(texturesOf(first))
  if (initial) showTexture(initial)
  viewed = first
  showSheet()
  updateActionBar()
  if (hadFocus) gameTitleEl.focus({ preventScroll: true })
}

function updateOwnRow() {
  ownRowEl.hidden = own.size === 0
  ownCountEl.textContent = String(own.size)
}

function ownChanged(keys: string[]) {
  if (editing && own.has(editing.key)) finishEditing()
  updateOwnRow()
  if (!own.size) ownUnsaved = false
  guardLeaving()
  outdateResult()
  if (viewed === OWN_GROUP) {
    if (own.size) showSheet()
    else {
      // Back to where the visitor came from, with the same texture.
      const homes = rail.groups.filter(g => !current || current.groups.includes(g))
      viewGroup(homes.includes(viewedBefore) ? viewedBefore : homes[0] ?? rail.groups[0], current ?? undefined)
    }
  } else for (const key of keys) sheet.refresh(key)
  if (current && keys.includes(current.key)) {
    updateLook()
    stage.setOriginal(current, scaler ? 'scaling' : loadingAssets ? 'waiting' : 'failed')
    void scaleCurrent()
  }
  updateActionBar()
}

/** Takes the visitor's own images: single PNGs, many of them, or whole packs. */
async function addOwn(files: OwnFile[]) {
  if (!game || !files.length) return
  if (packing || readAbort) {
    showAlert(packing ? 'Images cannot be added while a pack is being made.' : 'Another game is still being read. Add your images when it is done.')
    return
  }
  ownDrops.push(files)
  if (readingOwn) return // It takes them next.
  showAlert('')
  note = ''
  readingOwn = readOwnDrops(game)
  updateReading()
  await readingOwn
}

async function readOwnDrops(forGame: Game) {
  const keys: string[] = []
  const unknown: string[] = []
  const problems: { name: string; reason: string }[] = []
  let general = ''
  for (let files; (files = ownDrops.shift());) {
    try {
      const result = await readOwn(files, forGame.textures, done => {
        readCount = done
        updateReading()
      })
      const bytes = new Map([...own.values(), ...result.added].map(t => [t.key, t.png.length]))
      if ([...bytes.values()].reduce((sum, n) => sum + n, 0) > maxOwn) throw Error(`All your images together may take ${maxOwn / MiB} MB. Use fewer or smaller ones.`)
      for (const texture of result.added) {
        own.set(texture.key, texture)
        keys.push(texture.key)
      }
      unknown.push(...result.unknown)
      problems.push(...result.failed)
    } catch (err) {
      if (!(err instanceof Error) || err instanceof WorkerError) console.error(err)
      general = `These images were not added. ${err instanceof WorkerError ? 'The browser ran out of memory. Add fewer at a time.' : err instanceof Error ? err.message : ''}`.trim()
    }
  }
  readingOwn = null
  readCount = 0

  const changed = [...new Set(keys)]
  if (changed.length) {
    note = `${plural(changed.length, 'image')} added.`
    ownUnsaved = true
    resultHasOwn = false // A pack that waits to be saved does not hold these.
    ownChanged(changed)
    const only = changed.length === 1 ? forGame.textures.find(t => t.key === changed[0]) : undefined
    if (!only) viewGroup(OWN_GROUP)
    else {
      if (!texturesOf(viewed).includes(only)) viewGroup(OWN_GROUP, only)
      else if (only !== current) showTexture(only)
      sheet.select(only.key)
      showTab(ownTab) // It says what happens with the image.
    }
  }
  updateReading()
  if (changed.length) announce(note)

  const lines = general ? [general] : []
  if (problems.length) lines.push(`${problems[0].name} was not added. ${problems[0].reason}`)
  if (problems.length > 1) lines.push(`${problems.length - 1} more had problems too.`)
  if (unknown.length) {
    lines.push(`${unknown.length === 1 ? `The name ${unknown[0]} does not match` : `The names of ${unknown.length} images do not match`} a texture of this game. Drop each PNG on its own texture, or keep the name this page gave it.`)
  }
  if (!changed.length && !lines.length) lines.push('No PNG images were found. If you want to load another game, unzip it and drop the .nds file.')
  if (lines.length) showAlert(lines.join(' '))
}

/** Saves one PNG under the name the emulator uses, so it also finds its texture when it comes back. */
function savePng(key: string, png: Uint8Array<ArrayBuffer>) {
  saveFile(key, new Blob([png], { type: 'image/png' }))
}

function saveFile(name: string, blob: Blob) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000)
}

async function loadFile(file: File) {
  if (packing) return
  showAlert('')
  readAbort?.abort()
  const controller = new AbortController()
  readAbort = controller
  const seq = ++readSeq
  updateReading()
  let summary = ''
  try {
    await readingOwn // Images that were dropped before are not lost.
    if (seq !== readSeq || controller.signal.aborted) return
    if (file.size > MAX_ROM_BYTES) {
      showAlert('This file is too large for a DS game.')
      return
    }
    const head = new Uint8Array(await file.slice(0, 2).arrayBuffer())
    if (seq !== readSeq || controller.signal.aborted) return
    if (head.length >= 2 && head[0] === 0x50 && head[1] === 0x4b) {
      showAlert('This is a ZIP file. Unzip it and choose the .nds file inside.')
      return
    }
    const loaded = await readGame(file, controller.signal)
    if (seq !== readSeq || controller.signal.aborted) return
    if (!loaded.textures.length) {
      showAlert('No 3D textures were found in this game. Some games keep them in a format of their own, which this page cannot read.')
      return
    }
    applyGame(loaded)
    summary = `${gameTitleEl.textContent} loaded. ${plural(selectedTextures().length, 'texture')} selected.`
  } catch (err) {
    if (seq !== readSeq || controller.signal.aborted || isAbort(err)) return
    if (err instanceof Error && err.name === 'RomError') {
      showAlert(`This file could not be read as a DS game. ${err.message} Choose another .nds file.`)
    } else {
      console.error(err)
      showAlert('Something went wrong while reading this file. Reload the page and try again.')
    }
  } finally {
    if (readAbort === controller) {
      readAbort = null
      updateReading()
      announce(summary)
    }
  }
}

function showResult(
  pack: Pack,
  packGame: Game,
  packChoice: Choice,
  chosenGroups: string[],
  selection: RomTexture[],
  look: Look,
  special: number,
) {
  dismissResult()
  resultHasOwn = own.size > 0
  const blob = new Blob([pack.zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' })
  resultUrl = URL.createObjectURL(blob)
  unsaved = true
  savePackLink.href = resultUrl
  savePackLink.download = packFilename(packGame, packChoice, look)
  savePackLink.textContent = `Save texture pack (${formatBytes(pack.zip.byteLength)})`
  const facts = [packChoice === 'quality' ? 'Best quality' : 'Fast']
  if (hasTint(look)) facts.push(lookTitle(look))
  else if (look.detail) facts.push('more detail')
  if (special) facts.push(`${plural(special, 'texture')} with ${special === 1 ? 'its' : 'their'} own look`)
  resultSummaryEl.textContent = `${gameTitleEl.textContent}, ${facts.join(', ')}, ${plural(pack.textures, 'texture')}: ${chosenGroups.join(', ')}`

  const guessed = selection.filter(t => t.pairing === 'name' && !own.has(t.key)).length
  resultGuessedEl.hidden = guessed === 0
  if (guessed > 0) {
    resultGuessedEl.textContent = `${guessed} ${guessed === 1 ? 'texture has' : 'textures have'} guessed colours.`
  }

  resultLargeEl.hidden = pack.decoded <= residentBudget
  resultLargeEl.textContent = `The emulator keeps up to ${residentBudget / MiB} MB of pack textures in memory. All of this pack would take ${Math.round(pack.decoded / MiB)} MB. If textures stop changing after a while, select Apply / Reload there, or restart it.`

  resultSkippedListEl.replaceChildren()
  const skipped = packGame.skipped
  if (skipped.length > 0) {
    resultSkippedSummaryEl.textContent = `${skipped.length} ${
      skipped.length === 1 ? 'texture or file was' : 'textures or files were'
    } skipped while reading the ROM`
    const frag = document.createDocumentFragment()
    for (const item of skipped.slice(0, MAX_SKIPPED_ROWS)) {
      const li = document.createElement('li')
      const pathEl = document.createElement('span')
      pathEl.className = 'skipped-path'
      pathEl.textContent = item.path
      const reasonEl = document.createElement('span')
      reasonEl.className = 'skipped-reason'
      reasonEl.textContent = item.reason
      li.append(pathEl, ': ', reasonEl)
      frag.append(li)
    }
    if (skipped.length > MAX_SKIPPED_ROWS) {
      const more = document.createElement('li')
      more.className = 'skipped-more'
      more.textContent = `and ${skipped.length - MAX_SKIPPED_ROWS} more`
      frag.append(more)
    }
    resultSkippedListEl.append(frag)
    resultSkippedEl.open = false
    resultSkippedEl.hidden = false
  } else {
    resultSkippedEl.hidden = true
  }

  resultEl.hidden = false
  middleEl.scrollTop = 0
  // In a narrow window, scrolling would take Settings away.
  if (settingsEl.matches(':popover-open')) {
    resultWaits = true
    return
  }
  resultEl.scrollIntoView({ block: 'nearest' })
  if (openDialog()) tellDialog(packReady)
  else resultHeadingEl.focus()
}

async function startPack() {
  if (packing || reading || !scaler || !game) return
  const selection = selectedTextures()
  if (!selection.length) return

  const warning = finishEditing()
  dismissResult()
  showAlert(warning)
  note = ''
  packing = true
  setControlsDisabled(true)
  const hadFocus = document.activeElement === createPackBtn
  actionIdleEl.hidden = true
  actionWorkingEl.hidden = false
  if (hadFocus) cancelPackBtn.focus({ preventScroll: true })
  if (!barCovers()) actionBarEl.scrollIntoView({ block: 'nearest' })

  const total = selection.length
  const chosenGroups = rail.groups.filter(g => rail.selected.has(g))
  if (own.size) chosenGroups.push(own.size === 1 ? '1 image of yours' : `${own.size} images of yours`)
  const toScale = selection.filter(t => !own.has(t.key) && !made.has(t.key))
  const look = packLook
  const special = withOwnLook(selection)
  sheet.setWaiting(new Set(toScale.map(t => t.key)))
  const packGame = game
  const packChoice = choice
  const activeScaler = scaler

  progressEl.max = total
  progressEl.value = 0
  const initialEst = toScale.length ? activeScaler.estimate(toScale) : undefined
  progressLabelEl.textContent =
    initialEst !== undefined
      ? `0 of ${total} ${total === 1 ? 'texture' : 'textures'}, ${formatTime(initialEst)} left`
      : `0 of ${total} ${total === 1 ? 'texture' : 'textures'}`

  const controller = new AbortController()
  packAbort = controller
  guardLeaving()
  announce(`Creating texture pack for ${plural(total, 'texture')}.`)

  try {
    const pack = await activeScaler.pack(selection, {
      signal: controller.signal,
      own,
      ready: key => made.get(key),
      dress: dressOf,
      made(texture, png) {
        keep(texture.key, png)
        sheet.setDone(texture.key)
        if (texture === current) updateOwn()
      },
      report(done, count, left) {
        progressEl.max = count
        progressEl.value = done
        progressLabelEl.textContent =
          left !== undefined && done < count
            ? `${done} of ${count} ${count === 1 ? 'texture' : 'textures'}, ${formatTime(left)} left`
            : `${done} of ${count} ${count === 1 ? 'texture' : 'textures'}`
      },
    })
    if (controller.signal.aborted) {
      note = 'Cancelled. Nothing was saved.'
      announce(note)
      return
    }
    showResult(pack, packGame, packChoice, chosenGroups, selection, look, special)
    announce('Your texture pack is ready.')
  } catch (err) {
    if (controller.signal.aborted || isAbort(err)) {
      note = 'Cancelled. Nothing was saved.'
      announce(note)
      return
    }
    announce('')
    if (err instanceof WorkerError) {
      showAlert(memoryAdvice, 'pack')
    } else {
      console.error(err)
      const msg = err instanceof Error && err.message ? err.message : 'Something went wrong.'
      showAlert(`The pack could not be created. ${msg}`, 'pack')
    }
  } finally {
    if (packAbort === controller) packAbort = null
    packing = false
    sheet.setWaiting(null)
    guardLeaving()
    setControlsDisabled(false)
    if (filtersStale) syncFilters()
    const focused = document.activeElement === cancelPackBtn
    actionWorkingEl.hidden = true
    updateActionBar()
    if (focused) createPackBtn.focus({ preventScroll: true })
  }
}

async function startAssetLoad(again = false) {
  if (loadingAssets || assets) return
  loadingAssets = true
  if (document.activeElement === retryBtn) statusEl.focus({ preventScroll: true })
  retryBtn.hidden = true
  let shownMb = 0
  setStatus('Loading the upscaler, 0 MB so far')
  if (current) stage.setPending('waiting')
  try {
    const loaded = await loadAssets(bytes => {
      const mb = Math.floor(bytes / 1_000_000)
      if (mb !== shownMb) {
        shownMb = mb
        setStatus(`Loading the upscaler, ${mb} MB so far`)
      }
    }, again)
    let first = new Scaler(loaded, choice)
    await first.runtime()
    if (first.choice !== choice) first = new Scaler(loaded, choice) // The model was changed meanwhile.
    assets = loaded
    scaler = first
    setStatus('Ready')
    updateActionBar()
    if (current) void scaleCurrent()
  } catch (err) {
    console.error(err)
    setStatus('The upscaler could not be loaded. Check your connection.')
    retryBtn.hidden = false
    stage.setPending('failed')
  } finally {
    loadingAssets = false
  }
}

async function initDemo() {
  const raw = demoTexture()
  const demo: RomTexture = { ...raw, key: await makeKey(raw.source) }
  if (!game) showTexture(demo)
}

romInput.addEventListener('change', () => {
  const file = romInput.files?.[0]
  romInput.value = ''
  if (file) void loadFile(file)
})

dropZoneEl.addEventListener('click', e => {
  if (packing) return
  const target = e.target as Element | null
  if (target?.closest('label, input')) return
  romInput.value = ''
  romInput.click()
})

chooseAnotherBtn.addEventListener('click', () => {
  if (packing) return
  romInput.value = ''
  romInput.click()
})

retryBtn.addEventListener('click', () => {
  void startAssetLoad(true)
})

viewOwnBtn.addEventListener('click', () => {
  clearFileAlert()
  viewGroup(OWN_GROUP)
  showTab(ownTab)
  showSheetPlace()
})

selectAllBtn.addEventListener('click', () => {
  rail.setAll(true)
  selectionChanged()
})

clearAllBtn.addEventListener('click', () => {
  rail.setAll(false)
  selectionChanged()
})

chooseOwnBtn.addEventListener('click', () => ownInput.click())
ownInput.addEventListener('change', () => {
  const file = ownInput.files?.[0]
  ownInput.value = ''
  if (file && current) void addOwn([{ name: file.name, file, key: current.key, chosen: true }])
})

removeOwnBtn.addEventListener('click', () => {
  if (!current || packing || !own.delete(current.key)) return
  note = ''
  ownChanged([current.key])
  chooseOwnBtn.focus({ preventScroll: true })
})

addManyBtn.addEventListener('click', () => ownManyInput.click())
ownManyInput.addEventListener('change', () => {
  const files = [...(ownManyInput.files ?? [])].map(file => ({ name: file.name, file }))
  ownManyInput.value = ''
  void addOwn(files)
})

removeAllOwnBtn.addEventListener('click', () => {
  if (packing) return
  const keys = [...own.keys()]
  own.clear()
  note = `${plural(keys.length, 'image')} of yours removed.`
  ownChanged(keys)
  announce(note)
  sheetTitleEl.focus({ preventScroll: true })
})

byId<HTMLButtonElement>('close-alert').addEventListener('click', e => {
  showAlert('')
  const back = alertFrom
  if (back instanceof HTMLElement && back !== document.body && back.isConnected) back.focus({ preventScroll: e.detail > 0 }) // Only the keyboard needs to see where it is.
  const now = document.activeElement
  if (!now || now === document.body || alertRowEl.contains(now)) (game ? sheetTitleEl : statusEl).focus({ preventScroll: true })
})

saveOriginalBtn.addEventListener('click', () => {
  if (current) savePng(current.key, new Uint8Array(encodeTexture(current.key, current.source, true)))
})

saveScaledBtn.addEventListener('click', () => {
  const texture = current
  if (!texture) return
  const mine = own.get(texture.key)
  const plain = made.get(texture.key)
  if (mine) savePng(texture.key, mine.png)
  else if (plain && scaler) void finish(texture, plain, scaler).then(png => savePng(texture.key, png), err => {
    if (isAbort(err)) return
    console.error(err)
    showAlert('The PNG could not be made. Try again.', 'preview')
  })
})

for (const tab of [lookTab, ownTab]) {
  tab.addEventListener('click', () => showTab(tab))
  tab.addEventListener('keydown', e => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const next = e.key === 'Home' ? lookTab : e.key === 'End' ? ownTab : tab === lookTab ? ownTab : lookTab
    showTab(next)
    next.focus()
  })
}

for (const [id, all] of [['keep-looks', false], ['replace-looks', true]] as const) {
  byId<HTMLButtonElement>(id).addEventListener('click', () => {
    wholePackEl.close()
    changePack(all)
  })
}
byId<HTMLButtonElement>('cancel-whole-pack').addEventListener('click', () => wholePackEl.close())
window.addEventListener('storage', e => { if (e.key === filtersKey || e.key === null) syncFilters() })
// A phone can close a page in the background without asking.
document.addEventListener('visibilitychange', () => { if (document.hidden && isTouched()) keepFilter() })
window.addEventListener('pagehide', () => { if (isTouched()) keepFilter() })

byId<HTMLButtonElement>('keep-filter').addEventListener('click', () => removeFilterEl.close())
byId<HTMLButtonElement>('confirm-remove-filter').addEventListener('click', () => {
  removeFilterEl.close()
  removeFilter()
})

{
  const dialog = helpEl
  byId<HTMLButtonElement>('open-help').addEventListener('click', () => dialog.showModal())
  byId<HTMLButtonElement>('close-help').addEventListener('click', () => dialog.close())
  // A click on the area around it closes it. Selecting text that ends there does not.
  const beside = (e: MouseEvent) => {
    const { left, right, top, bottom } = dialog.getBoundingClientRect()
    return e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom
  }
  let pressedBeside = false
  dialog.addEventListener('pointerdown', e => { pressedBeside = beside(e) })
  dialog.addEventListener('click', e => { if (e.target === dialog && e.detail > 0 && pressedBeside && beside(e)) dialog.close() })
}
for (const dialog of dialogs) dialog.addEventListener('close', () => {
  const status = dialogStatus(dialog)
  const message = status.textContent!
  status.textContent = ''
  if (openDialog()) tellDialog(message)
  else if (message && !resultEl.hidden && unsaved) resultHeadingEl.focus()
})

// Safari does not count what the arrow keys reach in a radio group as :focus-visible.
document.addEventListener('keydown', () => document.documentElement.classList.add('by-key'), true)
document.addEventListener('pointerdown', () => document.documentElement.classList.remove('by-key'), true)

const sizes: Record<string, number> = { small: 0.5, medium: 1, large: 1.5 }
const settingsWindow = new SettingsWindow(id => byId(id === 'size' ? 'size-field' : 'settings-fields'), byId<HTMLButtonElement>('reset-settings'), () => {
  const page = document.documentElement
  stage.recolour()
  sheet.setSize(sizes[page.dataset.size!])
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!.content = getComputedStyle(page).getPropertyValue('--head').trim()
})

// Settings hangs from its button.
const openSettingsBtn = byId<HTMLButtonElement>('open-settings')
const placeSettings = () => {
  const { left, width, bottom } = openSettingsBtn.getBoundingClientRect()
  settingsEl.style.setProperty('--top', `${bottom}px`)
  settingsEl.style.setProperty('--button', `${document.documentElement.clientWidth - left - width / 2}px`)
}
settingsEl.addEventListener('toggle', () => {
  if (settingsEl.matches(':popover-open')) return
  // Whoever went on to something else is not called back.
  if (resultWaits && !resultEl.hidden && [document.body, openSettingsBtn].includes(document.activeElement as HTMLElement)) resultHeadingEl.focus()
  resultWaits = false
})
settingsEl.addEventListener('beforetoggle', () => {
  placeSettings()
  // The one in the editor counts. It is kept before anything is saved or copied.
  const count = filters.length + (editing && !editing.before && isTouched() ? 1 : 0)
  byId('backup-text').textContent = count ? `${plural(count, 'filter')}, only in this browser.` : 'No filters of yours yet.'
  byId<HTMLButtonElement>('copy-filters').disabled = !count
})
window.addEventListener('resize', placeSettings)
// On a phone the button scrolls away with the page.
window.addEventListener('scroll', () => {
  if (!settingsEl.matches(':popover-open')) return
  if (openSettingsBtn.getBoundingClientRect().bottom > 0) placeSettings()
  else settingsEl.hidePopover()
}, { passive: true })
document.addEventListener('focusin', ({ target }) => {
  if (settingsEl.matches(':popover-open') && target instanceof Node && !settingsEl.contains(target) && target !== openSettingsBtn) settingsEl.hidePopover()
})

// Filters can go into a file or a link, and come back from there.
byId('save-backup').addEventListener('click', () => {
  finishEditing()
  saveFile('nds-texture-studio-filters.json', new Blob([backupFor(filters, settingsWindow.values)], { type: 'application/json' }))
})
byId('copy-filters').addEventListener('click', () => {
  finishEditing()
  void copyLink(byId('copy-filters'), filters)
})
const backupInput = byId<HTMLInputElement>('backup-input')
byId('open-backup').addEventListener('click', () => backupInput.click())
backupInput.addEventListener('change', () => {
  const [file] = backupInput.files ?? []
  backupInput.value = ''
  if (file) void openBackup(file)
})

async function copyLink(button: HTMLElement, list: Filter[]) {
  const link = linkFor(location.href, list)
  try {
    await navigator.clipboard.writeText(link)
  } catch { // The browser does not allow it. The address bar can be copied from in any case. After a reload it still counts as the visitor's own.
    history.replaceState({ own: true }, '', link)
    settingsEl.hidePopover()
    showAlert('Your browser does not let this page copy. The link is in the address bar now, so you can copy it there.')
    return
  }
  announce('Link copied.')
  if (button.dataset.text) return
  button.dataset.text = button.textContent!
  button.style.minWidth = `${button.getBoundingClientRect().width}px`
  button.textContent = 'Copied'
  setTimeout(() => {
    button.textContent = button.dataset.text!
    delete button.dataset.text
    button.style.minWidth = ''
  }, 2000)
}

async function openBackup(file: File) {
  settingsEl.hidePopover()
  const backup = file.size < 1e6 ? readBackup(await file.text().catch(() => '')) : null
  if (!backup) return showAlert(`${file.name} was not saved by this page. Filters come in a file such as nds-texture-studio-filters.json.`)
  if (offerFilters(backup, backup.settings)) return
  showAlert(backup.missing ? `${unread(backup.missing)} in ${file.name} could not be read. You already have everything else in it.` : `You already have everything that is in ${file.name}.`)
}

const unread = (missing: number) => plural(missing, 'filter')

/** What the visitor is asked about at the moment. */
let offer: { filters: Filter[]; settings: Values | null } = { filters: [], settings: null }

/** Shows what new filters do and asks. Returns false if there is nothing new. */
function offerFilters({ filters: from, missing }: Brought, settings: Values | null): boolean {
  finishEditing()
  const fresh = newOnes(from, filters, newId)
  const { values } = settingsWindow
  const next = { filters: fresh, settings: settings && Object.keys(values).some(id => values[id] !== settings[id]) ? settings : null }
  // A question that is already open stays as it is.
  if (!fresh.length && !next.settings) return false
  offer = next
  const many = fresh.length !== 1
  byId('add-filters-heading').textContent = fresh.length ? `Add ${many ? `${fresh.length} filters` : fresh[0].name}?` : 'Use the page settings in this file?'
  byId('add-filters-text').textContent = !fresh.length
    ? 'They replace the settings you have now. You already have the filters in it.'
    : `${filters.length ? 'Your own filters stay as they are. ' : ''}${game ? `${many ? 'They stand' : 'It stands'} next to the other looks.` : `You find ${many ? 'them' : 'it'} under Look when a game is open.`}`
  if (missing) byId('add-filters-text').textContent += ` ${missing} more could not be read.`
  const status = dialogStatus(addFiltersEl)
  if (status.textContent !== packReady) status.textContent = ''
  byId('add-settings').hidden = !fresh.length || !offer.settings
  byId<HTMLInputElement>('add-settings-box').checked = false
  byId('confirm-add-filters').textContent = !fresh.length ? 'Use them' : many ? 'Add them' : 'Add it'
  const source = current?.source ?? demoTexture().source
  byId('add-filters-list').hidden = !fresh.length
  byId('add-filters-list').replaceChildren(...fresh.map(filter => {
    const item = document.createElement('li')
    const canvas = document.createElement('canvas')
    canvas.setAttribute('aria-hidden', 'true')
    drawPixels(canvas, tint(source, startOf(filter), !current || hasPlants(current)))
    const name = document.createElement('span')
    name.textContent = filter.name
    item.append(canvas, name)
    return item
  }))
  if (!addFiltersEl.open) addFiltersEl.showModal()
  return true
}

byId('cancel-add-filters').addEventListener('click', () => addFiltersEl.close())
byId('confirm-add-filters').addEventListener('click', () => {
  addFiltersEl.close()
  if (offer.settings && (!offer.filters.length || byId<HTMLInputElement>('add-settings-box').checked)) settingsWindow.restore(offer.settings)
  // Another tab may have added the same ones since the question came up.
  const fresh = newOnes(offer.filters, [...filters, ...loadFilters()], newId)
  if (!fresh.length) return
  const stored = storeNew(fresh)
  if (!stored) for (const { id } of fresh) unstored.set(id, null)
  filters = [...filters, ...fresh]
  lookPanel.setFilters(filters)
  updateLook()
  guardLeaving()
  note = fresh.length === 1 ? `${fresh[0].name} is added.` : `${fresh.length} filters are added.`
  announce(note)
  updateActionBar()
  if (!stored) showAlert('This browser does not store filters. You have them until you close this page.')
})
// Answered once is enough, also after a reload.
addFiltersEl.addEventListener('close', () => {
  if (filtersInLink(location.hash) && !history.state?.own) history.replaceState(null, '', location.pathname + location.search)
})

function openLink() {
  const brought = filtersInLink(location.hash)
  if (!brought || history.state?.own) return
  if (!brought.filters.length) showAlert('This link has no filter that can be read. Its end may be missing.')
  else if (!offerFilters(brought, null) && brought.missing) showAlert(`${unread(brought.missing)} in this link could not be read. Its end may be missing.`)
}
window.addEventListener('hashchange', openLink)

// The edges of the comparison.
const inspectorEl = byId<HTMLElement>('inspector')
const viewportEl = inspectorEl.querySelector<HTMLElement>('.stage-viewport')!
new Edge(byId('side-edge'), {
  range: drags.side,
  now: () => (inspectorEl.offsetWidth / innerWidth) * 100,
  at: x => ((innerWidth - x - byId('side-edge').offsetWidth) / innerWidth) * 100,
  set: (percent, done) => settingsWindow.drag('side', percent, done),
})
new Edge(byId('split-edge'), {
  range: drags.split,
  now: () => (viewportEl.offsetHeight / inspectorEl.clientHeight) * 100,
  // The name of the texture stands between the comparison and its edge.
  at: (_, y) => ((y - viewportEl.getBoundingClientRect().top - (byId('split-edge').offsetTop - viewportEl.offsetTop - viewportEl.offsetHeight)) / inspectorEl.clientHeight) * 100,
  set: (percent, done) => settingsWindow.drag('split', percent, done),
})

modelFieldset.addEventListener('change', e => {
  if (packing) return
  const target = e.target
  if (!(target instanceof HTMLInputElement) || target.name !== 'model') return
  const next: Choice | null = target.value === 'quality' || target.value === 'fast' ? target.value : null
  if (!next || next === choice) return
  choice = next
  note = ''
  outdateResult()
  forgetMade()
  sheet.refreshScaled()
  failedPreview = null
  if (alertAbout !== 'file') showAlert('')
  if (scaler) {
    scaler.close()
    scaler = null
  }
  if (assets) scaler = new Scaler(assets, choice)
  if (current) {
    stage.setOriginal(current, scaler ? 'scaling' : loadingAssets ? 'waiting' : 'failed')
    void scaleCurrent()
  }
  updateActionBar()
})

createPackBtn.addEventListener('click', () => {
  void startPack()
})

// Focus moves between these two. A held Enter key must not press them in turn.
for (const button of [createPackBtn, cancelPackBtn]) {
  button.addEventListener('keydown', e => { if (e.repeat && e.key === 'Enter') e.preventDefault() })
}

cancelPackBtn.addEventListener('click', e => {
  if (e.detail > 1) return // The second half of a double click on Create, which was in the same place.
  packAbort?.abort()
})

savePackLink.addEventListener('click', () => {
  unsaved = false
  if (resultOld) {
    resultHeadingEl.textContent = 'Your earlier pack'
    resultOldEl.textContent = 'Later changes are not in it.'
    updateActionBar()
  }
  if (resultHasOwn) ownUnsaved = false
  if (!resultOld) looksUnsaved = false
  guardLeaving()
})

anotherPackBtn.addEventListener('click', () => {
  outdateResult()
  announce('')
  updateActionBar()
  createPackBtn.focus()
})

let dragDepth = 0
const hasFiles = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes('Files'))
/** The texture under the pointer, on the sheet or on the stage. */
const tileAt = (e: DragEvent) => (game && e.target instanceof Element ? e.target.closest<HTMLElement>('.tile, .stage-viewport') : null)
let dropTile: HTMLElement | null = null
const dropText = () =>
  !game ? 'Drop your .nds file to load it' : dropTile ? 'Drop the PNG to replace this texture' : 'Drop PNG images, a pack or another .nds file'
/** Only a single PNG is meant for the texture under it. Some browsers do not tell what is being dragged. */
const maybeOnePng = ({ items }: DataTransfer) => items.length === 0 || (items.length === 1 && items[0].type === 'image/png')
const setDropTile = (tile: HTMLElement | null) => {
  if (tile === dropTile) return
  dropTile?.classList.remove('is-target')
  tile?.classList.add('is-target')
  dropTile = tile
  dropOverlayTextEl.textContent = dropText()
}
const setDragging = (active: boolean) => {
  document.body.classList.toggle('is-dragging-file', active)
  dropOverlayEl.hidden = !active
  dropOverlayTextEl.textContent = dropText()
  if (!active) setDropTile(null)
}

/** All files of a drop. Folders are opened. */
async function dropped(transfer: DataTransfer): Promise<{ name: string; file: File }[]> {
  // The entries must be taken before the first pause. Afterwards the browser empties the list.
  const entries = [...transfer.items].map(item => item.webkitGetAsEntry?.()).filter(entry => entry != null)
  if (!entries.some(entry => entry.isDirectory)) return [...transfer.files].map(file => ({ name: file.name, file }))
  const found: { name: string; file: File }[] = []
  const open = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.name.startsWith('.') || found.length > 5000) return
    if (entry.isFile) {
      found.push({ name: entry.name, file: await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)) })
      return
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    for (;;) {
      const part = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
      if (!part.length) return
      for (const inner of part) await open(inner)
    }
  }
  for (const entry of entries) await open(entry)
  return found
}

/** `key` is the texture it was dropped on. A single PNG is meant for it. */
async function takeDrop(transfer: DataTransfer, key: string | undefined) {
  let files
  openingDrops++ // Opening a folder takes a moment. No pack may start in it.
  updateReading()
  try {
    files = await dropped(transfer)
  } finally {
    openingDrops--
    updateReading()
  }
  const image = (name: string) => /\.png$/i.test(name)
  const images = files.filter(f => image(f.name) || (game && /\.zip$/i.test(f.name)))
  if (files.length === 1 && /\.json$/i.test(files[0].name)) return void openBackup(files[0].file)
  if (!images.length) {
    const rom = files.find(f => /\.nds$/i.test(f.name))
    if (rom || (files.length && !game)) void loadFile((rom ?? files[0]).file)
    else showAlert(files.length === 1 ? `${files[0].name} is not a PNG. Save it as a PNG and drop it again.` : 'No PNG images were found in there.')
    return
  }
  if (!game) {
    showAlert('Choose your .nds file first. Then drop your own images.')
    return
  }
  const single = images.length === 1 && image(images[0].name)
  void addOwn(images.map(f => (single && key ? { ...f, key } : f)))
}

window.addEventListener('dragenter', e => {
  if (!hasFiles(e)) return
  e.preventDefault()
  if (packing) return
  dragDepth++
  setDragging(true)
})

window.addEventListener('dragover', e => {
  if (!hasFiles(e)) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = packing ? 'none' : 'copy'
  if (!packing) setDropTile(e.dataTransfer && maybeOnePng(e.dataTransfer) ? tileAt(e) : null)
})

window.addEventListener('dragleave', e => {
  if (!hasFiles(e)) return
  dragDepth = Math.max(0, dragDepth - 1)
  if (dragDepth === 0 || e.relatedTarget === null) {
    dragDepth = 0
    setDragging(false)
  }
})

window.addEventListener('drop', e => {
  if (!e.dataTransfer || !hasFiles(e)) return
  e.preventDefault()
  const tile = tileAt(e)
  const key = tile?.dataset.key ?? (tile ? current?.key : undefined)
  dragDepth = 0
  setDragging(false)
  if (!packing) void takeDrop(e.dataTransfer, key).catch(err => {
    console.error(err)
    showAlert('These files could not be read. Drop them again.')
  })
})

window.addEventListener('dragend', () => {
  dragDepth = 0
  setDragging(false)
})

stage.setCover(true)

// Focused controls must not end up behind the bar, see style.css.
const measureBar = () => {
  document.documentElement.style.setProperty('--bar', `${barCovers() ? dockEl.offsetHeight : 0}px`)
}
new ResizeObserver(measureBar).observe(dockEl)
window.addEventListener('resize', measureBar)
// WebKit ignores the margin in style.css when the Tab key moves the focus.
document.addEventListener('focusin', ({ target }) => requestAnimationFrame(() => {
  if (!(target instanceof HTMLElement) || !target.matches(':focus-visible') || dockEl.contains(target) || settingsEl.contains(target) || !barCovers()) return
  const hidden = (target.closest('label') ?? target).getBoundingClientRect().bottom + 8 - dockEl.getBoundingClientRect().top
  if (hidden > 0) window.scrollBy(0, hidden)
}))

// Browsers put old values back after a reload.
for (const radio of modelFieldset.querySelectorAll('input')) radio.checked = radio.value === choice

void initDemo().then(openLink)
void startAssetLoad()
