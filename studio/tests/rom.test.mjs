import test from 'node:test'
import assert from 'node:assert/strict'
import { Reader, RomError, RomLimitError, lz, readRom, unpackProgram } from '../src/rom.ts'
import { extractTextures } from '../src/textures.ts'
import { groupOf, sharedGroup } from '../src/mkds.ts'
import {
  ascii,
  buildNarc,
  buildRom,
  buildSyntheticRom,
  concat,
  encodeLz10,
  encodeLz11,
  encodeProgram,
  u16le,
  u32le,
} from './build-rom.mjs'

test('Reader performs unsigned little-endian reads and throws RomError out of range', () => {
  const bytes = new Uint8Array([0x34, 0x12, 0x00, 0x80, 0x41, 0x42, 0x43, 0x44])
  const r = new Reader(bytes)
  assert.equal(r.size, 8)
  assert.equal(r.u8(0), 0x34)
  assert.equal(r.u16(0), 0x1234)
  assert.equal(r.u32(0), 0x80001234)
  assert.equal(r.text(4, 4), 'ABCD')
  assert.deepEqual(r.slice(4, 2), new Uint8Array([0x41, 0x42]))
  assert.equal(r.slice(8, 0).length, 0)

  const sub = new Reader(new Uint8Array([9, 9, 1, 2, 3, 4]).subarray(2))
  assert.equal(sub.size, 4)
  assert.equal(sub.u32(0), 0x04030201)

  for (const fn of [
    () => r.u8(-1),
    () => r.u8(8),
    () => r.u8(NaN),
    () => r.u8(1.5),
    () => r.u16(7),
    () => r.u32(5),
    () => r.u32(0xffffffff),
    () => r.slice(6, 3),
    () => r.slice(0, -1),
    () => r.slice(Number.MAX_SAFE_INTEGER, 1),
    () => r.text(5, 4),
  ]) {
    assert.throws(fn, RomError)
  }
})

test('lz decodes LZ10 and all three LZ11 length forms and rejects malformed streams', () => {
  // Hand-encoded LZ10: "ABABABAB" (2 literals + backreference len=6 dist=2)
  const lz10Hand = new Uint8Array([0x10, 8, 0, 0, 0x20, 65, 66, 0x30, 0x01])
  assert.deepEqual(lz(lz10Hand), ascii('ABABABAB'))

  const sample10 = Uint8Array.from({ length: 120 }, (_, i) => (i < 40 ? i % 5 : (i * 7) & 0xff))
  assert.deepEqual(lz(encodeLz10(sample10)), sample10)

  // LZ11 form 1 (h >= 2, 2-byte token, len = 5, dist = 1 -> 6x 0x5a)
  const lz11Short = new Uint8Array([0x11, 6, 0, 0, 0x40, 0x5a, 0x40, 0x00])
  assert.deepEqual(lz(lz11Short), new Uint8Array(6).fill(0x5a))

  // LZ11 form 2 (h === 0, 3-byte token, len = 25, dist = 2 -> 27 alternating bytes)
  const lz11Med = new Uint8Array([0x11, 27, 0, 0, 0x20, 0x11, 0x22, 0x00, 0x80, 0x01])
  assert.deepEqual(
    lz(lz11Med),
    Uint8Array.from({ length: 27 }, (_, i) => (i % 2 === 0 ? 0x11 : 0x22)),
  )

  // LZ11 form 3 (h === 1, 4-byte token, len = 300, dist = 3 -> 303 cycling bytes)
  const lz11Long = new Uint8Array([0x11, 303 & 0xff, 303 >>> 8, 0, 0x10, 1, 2, 3, 0x10, 0x01, 0xb0, 0x02])
  assert.deepEqual(
    lz(lz11Long),
    Uint8Array.from({ length: 303 }, (_, i) => (i % 3) + 1),
  )

  // Combined LZ11 encoder round-trip covering short, medium, and long backreferences
  const sample11 = concat([
    new Uint8Array(10).fill(0xaa),
    new Uint8Array(60).fill(0xbb),
    new Uint8Array(400).fill(0xcc),
    ascii('tail'),
  ])
  assert.deepEqual(lz(encodeLz11(sample11)), sample11)

  // Error cases: size 0, bad type, truncated header/stream, bad distance, overflow, limit
  for (const bad of [
    new Uint8Array([0x10, 0, 0, 0]),
    new Uint8Array([0x11, 0, 0, 0]),
    new Uint8Array([0x12, 4, 0, 0, 0, 1, 2, 3, 4]),
    new Uint8Array([0x10, 4, 0]),
    new Uint8Array([0x10, 4, 0, 0, 0x00, 1, 2]),
    new Uint8Array([0x10, 3, 0, 0, 0x80, 0x00, 0x00]),
    new Uint8Array([0x10, 4, 0, 0, 0x40, 0x41, 0x20, 0x00]),
  ]) {
    assert.throws(() => lz(bad), RomError)
  }
  assert.throws(() => lz(lz11Long, 100), RomError)
})

test('readRom expands named/nameless/reordered NARCs, LZ10/LZ11, nested archives, skips overlays, keeps fake LZ', () => {
  const { rom, fakeLz } = buildSyntheticRom()
  const parsed = readRom(rom)
  assert.equal(parsed.code, 'AMCE')
  assert.equal(parsed.title, 'TESTMKDS')
  assert.deepEqual(parsed.skipped, [])

  const byPath = new Map(parsed.files.map(f => [f.path, f.bytes]))
  assert.deepEqual([...byPath.keys()].sort(), [
    'data/Course/mansion_course.carc#mansion.nsbmd',
    'data/Course/mario_course.carc#course_model.nsbmd',
    'data/Course/mario_course.carc#sub/course_anim.nsbtp',
    'data/Course/mario_courseTex.carc#named.nsbtx',
    'data/Course/mario_courseTex.carc#only.nsbtx',
    'data/MainEffect.carc#0',
    'data/MainEffect.carc#1#leaf.bin',
    'data/raw_not_lz.bin',
  ])
  assert.deepEqual(byPath.get('data/MainEffect.carc#1#leaf.bin'), ascii('NESTED_OK'))
  assert.deepEqual(byPath.get('data/raw_not_lz.bin'), fakeLz)
})

test('readRom enforces nesting depth 6, detects FNT loops, and skips broken archives without aborting', () => {
  // Depth 6: 3 pairs of LZ10 + NARC (depth 0 -> 6) reaches the leaf.
  let payload = ascii('DEEP_LEAF')
  for (let i = 0; i < 3; i++) {
    payload = encodeLz10(buildNarc([{ path: `l${i}.bin`, bytes: payload }]))
  }
  const deepRom = buildRom({ files: [{ path: 'deep.carc', bytes: payload }] })
  const deepParsed = readRom(deepRom)
  assert.equal(deepParsed.files.length, 1)
  assert.equal(deepParsed.files[0].path, 'deep.carc#l2.bin#l1.bin#l0.bin')
  assert.deepEqual(deepParsed.files[0].bytes, ascii('DEEP_LEAF'))

  // One extra layer stops expanding at depth 6 without hanging or crashing.
  const deeperRom = buildRom({ files: [{ path: 'deeper.carc', bytes: encodeLz10(payload) }] })
  const deeperParsed = readRom(deeperRom)
  assert.equal(deeperParsed.files.length, 1)
  assert.notEqual(deeperParsed.files[0].path, 'deeper.carc#l2.bin#l1.bin#l0.bin')

  // Broken header/tables throw RomError
  assert.throws(() => readRom(new Uint8Array(32)), RomError)
  assert.throws(() => readRom(new Uint8Array(0x200)), RomError)

  // Directory loop in FNT throws RomError
  const loopFnt = concat([
    u32le(16), u16le(0), u16le(2),
    u32le(21), u16le(0), u16le(0xf000),
    new Uint8Array([0x81, 0x61]), u16le(0xf001), new Uint8Array([0]),
    new Uint8Array([0x81, 0x62]), u16le(0xf000), new Uint8Array([0]),
  ])
  const loopHeader = new Uint8Array(0x200)
  loopHeader.set(ascii('LOOP', 4), 0x0c)
  loopHeader.set(u32le(0x200), 0x40)
  loopHeader.set(u32le(loopFnt.length), 0x44)
  loopHeader.set(u32le(0x200 + 28), 0x48)
  loopHeader.set(u32le(8), 0x4c)
  const loopRom = concat([loopHeader, loopFnt, new Uint8Array(2), u32le(0), u32le(0)])
  assert.throws(() => readRom(loopRom), err => err instanceof RomError && /loop/i.test(err.message))

  // Broken single archive is reported in skipped while sibling files succeed
  const brokenNarc = concat([ascii('NARC', 4), new Uint8Array(16)])
  const mixedRom = buildRom({
    files: [
      { path: 'good.bin', bytes: ascii('OK') },
      { path: 'bad.narc', bytes: brokenNarc },
    ],
  })
  const mixed = readRom(mixedRom)
  assert.equal(mixed.files.length, 1)
  assert.equal(mixed.files[0].path, 'good.bin')
  assert.equal(mixed.skipped.length, 1)
  assert.equal(mixed.skipped[0].path, 'bad.narc')
  assert.ok(mixed.skipped[0].reason.length > 0)
})

test('truncated and byte-flipped synthetic ROMs either succeed cleanly or throw RomError', async () => {
  const { rom } = buildSyntheticRom()

  async function runAndCheck(bytes) {
    let parsed
    try {
      parsed = readRom(bytes)
    } catch (err) {
      assert.ok(err instanceof RomError, `Expected RomError, got ${err?.constructor?.name}: ${err?.message}`)
      return
    }
    // Once the file table is readable, a damaged file is skipped and never stops the others.
    const { textures } = await extractTextures(parsed.files, groupOf, sharedGroup)
    for (const tex of textures) {
      assert.equal(tex.source.data.length, tex.source.width * tex.source.height * 4)
      assert.ok(['clamp', 'mirror', 'repeat'].includes(tex.wrap.x))
      assert.ok(['clamp', 'mirror', 'repeat'].includes(tex.wrap.y))
    }
  }

  // Truncation sweep: dense across header/tables plus evenly spaced across the full ROM.
  const cutLengths = new Set([0, 1, 2, 4, 15, 16, 0x40, 0x48, 0x5f, 0x60, 0x61, 0x1ff, 0x200, rom.length - 1])
  for (let i = 0; i < 120; i++) {
    cutLengths.add(Math.floor((i * rom.length) / 120))
  }
  for (const len of cutLengths) {
    await runAndCheck(rom.subarray(0, len))
  }

  // Fixed-seed Mulberry32 PRNG for reproducible byte flips across header, tables, and payloads.
  let state = 0x5eeda11
  const nextU32 = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return (t ^ (t >>> 14)) >>> 0
  }

  for (let trial = 0; trial < 150; trial++) {
    const mutated = rom.slice()
    const flips = 1 + (nextU32() % 4)
    for (let f = 0; f < flips; f++) {
      const pos = nextU32() % mutated.length
      mutated[pos] ^= 1 + (nextU32() % 255)
    }
    await runAndCheck(mutated)
  }
})

test('a bad archive member or file range is skipped and the rest is kept', () => {
  const narc = buildNarc([{ path: 'a', bytes: ascii('AAAA') }, { path: 'b', bytes: ascii('BBBB') }])
  const at = narc.findIndex((_, i) => ascii('BTAF').every((c, k) => narc[i + k] === c))
  narc.set(u32le(0xffffff), at + 12 + 4) // end of member a
  const rom = buildRom({ files: [{ path: 'bad', bytes: ascii('1234') }, { path: 'good', bytes: ascii('OK') }, { path: 'n', bytes: narc }] })
  const fat = new Reader(rom).u32(0x48)
  rom.set(u32le(0xffffff0), fat + 4) // end of the first file
  const { files, skipped } = readRom(rom)
  assert.deepEqual(files.map(f => f.path), ['good', 'n#b'])
  assert.deepEqual(skipped.map(f => f.path), ['bad', 'n#a'])
})

test('the main program is unpacked, and anything that is not packed is returned as it is', () => {
  const plain = concat([ascii('START'), ...Array.from({ length: 40 }, (_, i) => ascii(`row ${i % 7} `)), new Uint8Array(300)])
  const packed = encodeProgram(plain, 5)
  assert.ok(packed.length < plain.length)
  assert.deepEqual(unpackProgram(packed), plain)
  assert.deepEqual(readRom(buildRom({ files: [{ path: 'f', bytes: ascii('x') }], program: packed })).program, plain)
  assert.equal(unpackProgram(plain), plain)
  for (let i = 0; i < packed.length; i++) {
    const damaged = packed.slice()
    damaged[i] ^= 0xff
    assert.ok(unpackProgram(damaged) instanceof Uint8Array)
    unpackProgram(packed.subarray(0, i))
  }
  const outside = buildRom({ files: [{ path: 'f', bytes: ascii('x') }] })
  outside.set(u32le(0xffffff0), 0x20)
  assert.equal(readRom(outside).program.length, 0)
})

test('ROMs that ask for far more files, names or memory than a real game are refused quickly', () => {
  const limit = pattern => err => err instanceof RomLimitError && pattern.test(err.message)

  const body = concat([u16le(65535), u16le(0), new Uint8Array(65535 * 8)])
  const empty = concat([
    ascii('NARC'), u16le(0xfffe), u16le(0x100), u32le(16 + 8 + body.length + 8), u16le(16), u16le(2),
    ascii('BTAF'), u32le(8 + body.length), body, ascii('GMIF'), u32le(8),
  ])
  assert.equal(readRom(buildRom({ files: [{ path: 'one', bytes: empty }] })).files.length, 65535)
  assert.throws(() => readRom(buildRom({ files: [1, 2, 3, 4].map(i => ({ path: `n${i}`, bytes: empty })) })), limit(/far more files/))

  // 200 folders that all point to the same list of 2,000 names.
  const root = concat([...Array.from({ length: 200 }, (_, i) => concat([new Uint8Array([0x81, 0x61]), u16le(0xf001 + i)])), new Uint8Array(1)])
  const list = concat([...Array.from({ length: 2000 }, () => new Uint8Array([1, 0x78])), new Uint8Array(1)])
  const table = 201 * 8
  const fnt = concat([
    u32le(table), u16le(0), u16le(201),
    ...Array.from({ length: 200 }, () => concat([u32le(table + root.length), u16le(0), u16le(0xf000)])),
    root, list,
  ])
  const header = new Uint8Array(0x200)
  header.set(u32le(0x200), 0x40)
  header.set(u32le(fnt.length), 0x44)
  header.set(u32le(0x200 + fnt.length), 0x48)
  header.set(u32le(8), 0x4c)
  assert.throws(() => readRom(concat([header, fnt, new Uint8Array(8)])), limit(/far more files/))

  const deep = Array.from({ length: 6 }, () => 'd'.repeat(100)).join('/')
  assert.throws(() => readRom(buildRom({ files: [{ path: deep, bytes: ascii('x') }] })), /path that is too long/)

  // One 16 MiB stream of zeros, used by 40 files.
  const size = 0xffffff
  const stream = [0x11, 0xff, 0xff, 0xff]
  let done = 1
  const tokens = [[0, [0]]]
  while (done < size) {
    const len = Math.min(65808, size - done)
    const m = len - 0x111
    tokens.push([1, [0x10 | (m >>> 12), (m >>> 4) & 255, (m & 15) << 4, 0]])
    done += len
  }
  for (let i = 0; i < tokens.length; i += 8) {
    const part = tokens.slice(i, i + 8)
    stream.push(part.reduce((f, [back], k) => f | (back << (7 - k)), 0), ...part.flatMap(t => t[1]))
  }
  const bomb = new Uint8Array(stream)
  assert.equal(lz(bomb).length, size)
  assert.throws(() => lz(bomb, size, () => { throw new RomLimitError('no') }), limit(/no/))
  assert.throws(() => readRom(buildRom({ files: Array.from({ length: 40 }, (_, i) => ({ path: `z${i}`, bytes: bomb })) })), limit(/512 MiB/))

  // 600 archive members that all cover the same 1 MiB.
  const shared = buildNarc([...Array.from({ length: 599 }, () => ({ path: 'm', bytes: new Uint8Array(0) })), { path: 'm', bytes: new Uint8Array(1 << 20) }], { named: false })
  for (let i = 0; i < 600; i++) shared.set(concat([u32le(0), u32le(1 << 20)]), 28 + 8 * i)
  assert.throws(() => readRom(buildRom({ files: [{ path: 'n', bytes: shared }] })), limit(/512 MiB/))

  // 200,001 file ranges outside the ROM.
  const ranges = concat(Array.from({ length: 200_001 }, () => new Uint8Array([1, 0, 0, 0, 0, 0, 0, 0])))
  header.set(u32le(9), 0x44)
  header.set(u32le(0x20c), 0x48)
  header.set(u32le(ranges.length), 0x4c)
  const names = concat([u32le(8), u16le(0), u16le(1), new Uint8Array(4)])
  assert.throws(() => readRom(concat([header, names, ranges])), limit(/far more files/))

  // A program that claims to grow beyond the limit stays as it is.
  const program = concat([new Uint8Array(24), u32le(16 | (8 << 24)), u32le(0xffffff00)])
  assert.equal(unpackProgram(program), program)

  // 600 files that all cover the same 1 MiB of the ROM.
  const same = buildRom({ files: Array.from({ length: 600 }, (_, i) => ({ path: `s${i}`, bytes: new Uint8Array(i ? 0 : 1 << 20) })) })
  const view = new Reader(same)
  const fat = view.u32(0x48)
  const big = Array.from({ length: 600 }, (_, i) => same.slice(fat + 8 * i, fat + 8 * i + 8)).find(range => new Reader(range).u32(4) - new Reader(range).u32(0) === 1 << 20)
  for (let i = 0; i < 600; i++) same.set(big, fat + 8 * i)
  assert.throws(() => readRom(same), limit(/512 MiB/))

  // An archive with thousands of sections is not an archive.
  const sections = concat([ascii('NARC'), u16le(0xfffe), u16le(0x100), u32le(0), u16le(16), u16le(19), ascii('BTAF'), u32le(12), u32le(0), ascii('GMIF'), u32le(8), ...Array.from({ length: 17 }, (_, i) => concat([ascii(`X${i}`, 4), u32le(8)]))])
  const many = readRom(buildRom({ files: [{ path: 'n', bytes: sections }] }))
  assert.deepEqual([many.files.length, many.skipped.length], [0, 1])

  // Nested archives cannot build ever longer paths.
  let nested = ascii('x')
  for (let i = 0; i < 6; i++) nested = buildNarc([{ path: 'p'.repeat(100), bytes: nested }])
  const long = readRom(buildRom({ files: [{ path: 'n', bytes: nested }] }))
  assert.deepEqual(long.files, [])
  assert.match(long.skipped[0].reason, /too long/)
})
