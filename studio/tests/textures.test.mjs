import test from 'node:test'
import assert from 'node:assert/strict'
import { makeKey } from '../src/pack.ts'
import { RomError, RomLimitError, readRom } from '../src/rom.ts'
import { decodeTexture, extractTextures } from '../src/textures.ts'
import { courses, gameVariants, groupOf, isMkds, sharedGroup } from '../src/mkds.ts'
import {
  ascii,
  bgr555,
  buildBtp0,
  buildMdl0,
  buildNitro3d,
  buildSpa,
  buildSyntheticRom,
  buildTex0,
  concat,
  paletteBytes,
  u16le,
  u32le,
} from './build-rom.mjs'

test('decodeTexture matches exact RGBA8 output across formats 1 to 7, format 5 modes, and c0', () => {
  // Format 1 (A3I5): alpha 0 keeps RGB, palette overread yields 0
  const palRgb = paletteBytes([bgr555(31, 0, 0), bgr555(0, 31, 0), bgr555(0, 0, 31)])
  const f1 = decodeTexture(1, 4, 1, 1, new Uint8Array([(0 << 5) | 1, (1 << 5) | 0, (7 << 5) | 2, (4 << 5) | 5]), palRgb)
  assert.deepEqual(
    f1,
    new Uint8Array([
      0, 255, 0, 0,
      255, 0, 0, 36,
      0, 0, 255, 255,
      0, 0, 0, 146,
    ]),
  )

  // Format 2 (2bpp): c0 off vs on, plus palette overread at index 3
  const f2Tex = new Uint8Array([0b11_10_01_00])
  assert.deepEqual(
    decodeTexture(2, 4, 1, 0, f2Tex, palRgb),
    new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 255]),
  )
  assert.deepEqual(
    decodeTexture(2, 4, 1, 1, f2Tex, palRgb),
    new Uint8Array([0, 0, 0, 0, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 255]),
  )

  // Format 3 (4bpp): c0 off vs on, plus palette overread at index 15
  const palCmy = paletteBytes([bgr555(31, 31, 0), bgr555(0, 31, 31), bgr555(31, 0, 31)])
  const f3Tex = new Uint8Array([0x10, 0xf2])
  assert.deepEqual(
    decodeTexture(3, 4, 1, 0, f3Tex, palCmy),
    new Uint8Array([255, 255, 0, 255, 0, 255, 255, 255, 255, 0, 255, 255, 0, 0, 0, 255]),
  )
  assert.deepEqual(
    decodeTexture(3, 4, 1, 1, f3Tex, palCmy),
    new Uint8Array([0, 0, 0, 0, 0, 255, 255, 255, 255, 0, 255, 255, 0, 0, 0, 255]),
  )

  // Format 4 (8bpp): c0 off vs on, plus palette overread at index 200
  const palMid = paletteBytes([bgr555(16, 0, 0), bgr555(0, 16, 0), bgr555(0, 0, 16)])
  const f4Tex = new Uint8Array([0, 1, 2, 200])
  assert.deepEqual(
    decodeTexture(4, 4, 1, 0, f4Tex, palMid),
    new Uint8Array([132, 0, 0, 255, 0, 132, 0, 255, 0, 0, 132, 255, 0, 0, 0, 255]),
  )
  assert.deepEqual(
    decodeTexture(4, 4, 1, 1, f4Tex, palMid),
    new Uint8Array([0, 0, 0, 0, 0, 132, 0, 255, 0, 0, 132, 255, 0, 0, 0, 255]),
  )

  // Format 5 (4x4 compressed): all 4 modes in an 8x8 texture (4 blocks)
  const f5Pal = paletteBytes([
    bgr555(31, 0, 16), // [255, 0, 132, 255]
    bgr555(16, 1, 8),  // [132, 8, 66, 255]
    bgr555(12, 12, 12), // [99, 99, 99, 255]
    bgr555(24, 8, 24), // [198, 66, 198, 255]
  ])
  const f5Tex = concat([u32le(0xe4e4e4e4), u32le(0xe4e4e4e4), u32le(0xe4e4e4e4), u32le(0xe4e4e4e4)])
  const f5Idx = concat([u16le(0 << 14), u16le(1 << 14), u16le(2 << 14), u16le(3 << 14)])
  const f5 = decodeTexture(5, 8, 8, 0, new Uint8Array(0), f5Pal, f5Tex, f5Idx)
  const pixelAt = (x, y) => Array.from(f5.subarray((y * 8 + x) * 4, (y * 8 + x) * 4 + 4))

  // Mode 0 (top-left block): slot 2 = pal[2], slot 3 = transparent
  assert.deepEqual(pixelAt(0, 0), [255, 0, 132, 255])
  assert.deepEqual(pixelAt(1, 0), [132, 8, 66, 255])
  assert.deepEqual(pixelAt(2, 0), [99, 99, 99, 255])
  assert.deepEqual(pixelAt(3, 0), [0, 0, 0, 0])

  // Mode 1 (top-right block): slot 2 = 8-bit average [(255+132)>>1, (0+8)>>1, (132+66)>>1], slot 3 = transparent
  assert.deepEqual(pixelAt(6, 0), [193, 4, 99, 255])
  assert.deepEqual(pixelAt(7, 0), [0, 0, 0, 0])

  // Mode 2 (bottom-left block): slot 2 = pal[2], slot 3 = pal[3]
  assert.deepEqual(pixelAt(2, 4), [99, 99, 99, 255])
  assert.deepEqual(pixelAt(3, 4), [198, 66, 198, 255])

  // Mode 3 (bottom-right block): 5/8 and 3/8 blends re-quantized via 5-bit expansion
  assert.deepEqual(pixelAt(6, 4), [214, 0, 107, 255])
  assert.deepEqual(pixelAt(7, 4), [181, 0, 90, 255])

  // Format 6 (A5I3): alpha 0 keeps RGB, palette overread yields 0
  const f6 = decodeTexture(6, 4, 1, 1, new Uint8Array([(0 << 3) | 2, (16 << 3) | 0, (31 << 3) | 1, (8 << 3) | 7]), palRgb)
  assert.deepEqual(
    f6,
    new Uint8Array([
      0, 0, 255, 0,
      255, 0, 0, 132,
      0, 255, 0, 255,
      0, 0, 0, 66,
    ]),
  )

  // Format 7 (Direct RGBA5551): alpha bit 0 yields four zero bytes regardless of RGB bits
  const f7Tex = paletteBytes([
    bgr555(31, 0, 16, 1),
    bgr555(31, 31, 31, 0),
    bgr555(0, 31, 0, 1),
    bgr555(10, 20, 30, 0),
  ])
  assert.deepEqual(
    decodeTexture(7, 4, 1, 0, f7Tex),
    new Uint8Array([255, 0, 132, 255, 0, 0, 0, 0, 0, 255, 0, 255, 0, 0, 0, 0]),
  )

  // Truncated texel data and invalid formats throw RomError
  assert.throws(() => decodeTexture(1, 4, 1, 0, new Uint8Array(3), palRgb), RomError)
  assert.throws(() => decodeTexture(2, 4, 1, 0, new Uint8Array(0), palRgb), RomError)
  assert.throws(() => decodeTexture(3, 4, 1, 0, new Uint8Array(1), palRgb), RomError)
  assert.throws(() => decodeTexture(4, 4, 1, 0, new Uint8Array(3), palRgb), RomError)
  assert.throws(() => decodeTexture(5, 4, 4, 0, new Uint8Array(0), f5Pal, new Uint8Array(3), new Uint8Array(2)), RomError)
  assert.throws(() => decodeTexture(5, 4, 4, 0, new Uint8Array(0), f5Pal, new Uint8Array(4), new Uint8Array(1)), RomError)
  assert.throws(() => decodeTexture(6, 4, 1, 0, new Uint8Array(3), palRgb), RomError)
  assert.throws(() => decodeTexture(7, 4, 1, 0, new Uint8Array(7)), RomError)
  assert.throws(() => decodeTexture(0, 4, 1, 0, new Uint8Array(16)), RomError)
  assert.throws(() => decodeTexture(8, 4, 1, 0, new Uint8Array(16)), RomError)
})

test('extractTextures handles pairings, fallbacks, shared SPA texels, and per-course wraps on synthetic ROM', async () => {
  const synth = buildSyntheticRom()
  const rom = readRom(synth.rom)
  const { textures, skipped } = await extractTextures(rom.files, groupOf, sharedGroup)

  assert.equal(textures.length, 13)
  assert.equal(skipped.length, 1)
  assert.equal(skipped[0].path, 'data/Course/mario_courseTex.carc#named.nsbtx')
  assert.match(skipped[0].reason, /no_palette_tex/)

  const byKey = new Map(textures.map(t => [t.key, t]))

  // Model + animation pairs both present on anim_tex
  const animModelKey = await makeKey({
    width: 8,
    height: 8,
    data: decodeTexture(4, 8, 8, 1, synth.texels.animTex, synth.palettes.animModelPal),
  })
  const animBtpKey = await makeKey({
    width: 8,
    height: 8,
    data: decodeTexture(4, 8, 8, 1, synth.texels.animTex, synth.palettes.animBtpPal),
  })
  assert.equal(byKey.get(animModelKey)?.pairing, 'model')
  assert.equal(byKey.get(animBtpKey)?.pairing, 'animation')
  assert.deepEqual(byKey.get(animModelKey)?.wrap, { x: 'repeat', y: 'mirror' })
  assert.deepEqual(byKey.get(animBtpKey)?.wrap, { x: 'repeat', y: 'mirror' })

  // No name fallback when an explicit model pair exists
  const pairExplicitKey = await makeKey({
    width: 8,
    height: 8,
    data: decodeTexture(3, 8, 8, 0, synth.texels.pairTex, synth.palettes.pairExplicitPal),
  })
  const pairDecoyKey = await makeKey({
    width: 8,
    height: 8,
    data: decodeTexture(3, 8, 8, 0, synth.texels.pairTex, synth.palettes.pairDecoyPal),
  })
  assert.equal(byKey.get(pairExplicitKey)?.pairing, 'model')
  assert.equal(byKey.has(pairDecoyKey), false)

  // Only-palette fallback and name fallback
  const onlyPalKey = await makeKey({
    width: 8,
    height: 8,
    data: decodeTexture(1, 8, 8, 0, synth.texels.a3i5Tex, synth.palettes.a3i5Pal),
  })
  assert.equal(byKey.get(onlyPalKey)?.pairing, 'only-palette')
  assert.deepEqual(byKey.get(onlyPalKey)?.groups, ['Mario Circuit'])

  const namePlKey = await makeKey({
    width: 8,
    height: 8,
    data: decodeTexture(6, 8, 8, 0, synth.texels.a5i3Tex, synth.palettes.a5i3Pal),
  })
  assert.equal(byKey.get(namePlKey)?.pairing, 'name')

  // Direct format 7 with mirror-without-repeat bits -> clamp/clamp
  const directKey = await makeKey({
    width: 8,
    height: 8,
    data: decodeTexture(7, 8, 8, 0, synth.texels.directTex),
  })
  assert.equal(byKey.get(directKey)?.pairing, 'direct')
  assert.deepEqual(byKey.get(directKey)?.wrap, { x: 'clamp', y: 'clamp' })

  // Same texture name 'road' in two courses gets each course's own wrap mode
  const roads = textures.filter(t => t.name === 'road')
  assert.equal(roads.length, 2)
  const marioRoad = roads.find(t => t.groups.includes('Mario Circuit'))
  const mansionRoad = roads.find(t => t.groups.includes("Luigi's Mansion"))
  assert.deepEqual(marioRoad?.wrap, { x: 'repeat', y: 'clamp' })
  assert.deepEqual(mansionRoad?.wrap, { x: 'clamp', y: 'mirror' })

  // Shared SPA particle texels (entry 1 uses entry 0's texels with entry 1's palette)
  const part0Key = await makeKey({
    width: 8,
    height: 8,
    data: decodeTexture(1, 8, 8, 0, synth.texels.partTex, synth.palettes.partPal0),
  })
  const part1Key = await makeKey({
    width: 8,
    height: 8,
    data: decodeTexture(1, 8, 8, 0, synth.texels.partTex, synth.palettes.partPal1),
  })
  assert.equal(byKey.get(part0Key)?.pairing, 'particle')
  assert.deepEqual(byKey.get(part0Key)?.wrap, { x: 'repeat', y: 'mirror' })
  assert.deepEqual(byKey.get(part0Key)?.groups, [sharedGroup])
  assert.equal(byKey.get(part1Key)?.pairing, 'particle')
  assert.deepEqual(byKey.get(part1Key)?.wrap, { x: 'clamp', y: 'repeat' })
  assert.deepEqual(byKey.get(part1Key)?.groups, [sharedGroup])
})

test('wrap scoping, wrap precedence, duplicate key merging, and per-file error isolation', async () => {
  const palA = paletteBytes([bgr555(31, 0, 0), bgr555(0, 31, 0)])
  const palB = paletteBytes([bgr555(0, 0, 31), bgr555(31, 31, 0)])
  const texA = new Uint8Array(16).fill(0x55)
  const texB = new Uint8Array(16).fill(0x00)
  const texC = new Uint8Array(16).fill(0x01)

  const courseABmd = buildNitro3d('BMD0', [
    buildMdl0([
      { name: 'm1', texture: 'shared_name', palette: 'p', wrapX: 'clamp', wrapY: 'mirror' },
      { name: 'm2', texture: 'dup_tex', palette: 'p', wrapX: 'repeat', wrapY: 'clamp' },
    ]),
    buildTex0({
      textures: [
        { name: 'shared_name', width: 8, height: 8, format: 2, texels: texA },
        { name: 'dup_tex', width: 8, height: 8, format: 2, texels: texA },
      ],
      palettes: [{ name: 'p', data: palA }],
    }),
  ])

  const courseBBmd = buildNitro3d('BMD0', [
    buildMdl0([
      { name: 'm1', texture: 'shared_name', palette: 'p', wrapX: 'repeat', wrapY: 'clamp' },
      { name: 'm2', texture: 'kart_only', palette: 'p', wrapX: 'repeat', wrapY: 'repeat' },
    ]),
    buildTex0({
      textures: [{ name: 'shared_name', width: 8, height: 8, format: 2, texels: texB }],
      palettes: [{ name: 'p', data: palB }],
    }),
  ])

  // Course C has no local materials: 'shared_name' falls back to all courses (repeat/mirror),
  // while 'kart_only' prefers sharedGroup (mirror/clamp) over Course B (repeat/repeat).
  // 'dup_by_name' has no model/animation pair so it registers first as 'name', then merges with Course A's 'model'.
  const courseCBtx = buildNitro3d('BTX0', [
    buildTex0({
      textures: [
        { name: 'shared_name', width: 8, height: 8, format: 2, texels: texC },
        { name: 'kart_only', width: 8, height: 8, format: 2, texels: texB },
        { name: 'dup_by_name', width: 8, height: 8, format: 2, texels: texA },
      ],
      palettes: [
        { name: 'p', data: palA },
        { name: 'dup_by_name', data: palA },
      ],
    }),
  ])

  const sharedMdl = buildNitro3d('BMD0', [
    buildMdl0([{ name: 'ms', texture: 'kart_only', palette: 'p', wrapX: 'mirror', wrapY: 'clamp' }]),
  ])

  // BTP0 placed BEFORE BMD0 pairing dup_tex with 'p' verifies model beats animation regardless of order.
  const btpFirst = buildBtp0([{ texture: 'dup_tex', palette: 'p' }])
  const brokenBtx = concat([ascii('BTX0', 4), new Uint8Array(6)])

  const files = [
    { path: 'a/anim.nsbtp', bytes: btpFirst },
    { path: 'b/broken.nsbtx', bytes: brokenBtx },
    { path: 'c/course_c.nsbtx', bytes: courseCBtx },
    { path: 's/shared.nsbmd', bytes: sharedMdl },
    { path: 'a/course_a.nsbmd', bytes: courseABmd },
    { path: 'b/course_b.nsbmd', bytes: courseBBmd },
  ]
  const groupFn = p => (p.startsWith('a/') ? 'Course A' : p.startsWith('b/') ? 'Course B' : p.startsWith('c/') ? 'Course C' : 'Shared')
  const { textures, skipped } = await extractTextures(files, groupFn, 'Shared')

  assert.equal(skipped.length, 1)
  assert.equal(skipped[0].path, 'b/broken.nsbtx')

  const byKey = new Map(textures.map(t => [t.key, t]))
  const keyA = await makeKey({ width: 8, height: 8, data: decodeTexture(2, 8, 8, 0, texA, palA) })
  const keyB = await makeKey({ width: 8, height: 8, data: decodeTexture(2, 8, 8, 0, texB, palB) })
  const keyC = await makeKey({ width: 8, height: 8, data: decodeTexture(2, 8, 8, 0, texC, palA) })
  const keyKart = await makeKey({ width: 8, height: 8, data: decodeTexture(2, 8, 8, 0, texB, palA) })

  // keyA appears in Course C (dup_by_name as 'name', clamp/clamp) and Course A (shared_name clamp/mirror + dup_tex repeat/clamp):
  // merged groups sorted & unique, wrap = repeat/mirror, pairing = model (beats animation and name).
  assert.deepEqual(byKey.get(keyA)?.groups, ['Course A', 'Course C'])
  assert.deepEqual(byKey.get(keyA)?.wrap, { x: 'repeat', y: 'mirror' })
  assert.equal(byKey.get(keyA)?.pairing, 'model')

  // Course B's shared_name keeps Course B's wrap
  assert.deepEqual(byKey.get(keyB)?.wrap, { x: 'repeat', y: 'clamp' })

  // Course C's shared_name falls back to all materials (Course A + Course B => repeat/mirror)
  assert.deepEqual(byKey.get(keyC)?.wrap, { x: 'repeat', y: 'mirror' })

  // Course C's kart_only uses Shared group material (mirror/clamp) rather than Course B (repeat/repeat)
  assert.deepEqual(byKey.get(keyKart)?.wrap, { x: 'mirror', y: 'clamp' })

  // Truncated texel data skips only that texture while sibling textures in the same TEX0 succeed.
  const partialBtx = buildNitro3d('BTX0', [
    buildTex0({
      textures: [
        { name: 'ok_tex', width: 8, height: 8, format: 2, texels: texA },
        { name: 'short_tex', width: 8, height: 8, format: 4, texels: new Uint8Array(8) },
      ],
      palettes: [{ name: 'only_p', data: palA }],
    }),
  ])
  const partial = await extractTextures([{ path: 'partial.nsbtx', bytes: partialBtx }], () => 'Test')
  assert.equal(partial.textures.length, 1)
  assert.equal(partial.textures[0].name, 'ok_tex')
  assert.equal(partial.skipped.length, 1)
  assert.equal(partial.skipped[0].path, 'partial.nsbtx')
  assert.match(partial.skipped[0].reason, /short_tex/)
})

test('mkds helpers identify ROM codes, map all course file name forms, and order cups', () => {
  assert.equal(isMkds('AMCE'), true)
  assert.equal(isMkds('AMCP'), true)
  assert.equal(isMkds('AMCJ'), true)
  assert.equal(isMkds('NTRJ'), false)
  assert.equal(isMkds(''), false)

  assert.equal(groupOf('data/MainEffect.carc#0'), sharedGroup)
  assert.equal(groupOf('data/Scene/Race.carc#a.nsbtx'), sharedGroup)
  assert.equal(groupOf('data/KartModelMain.carc#kart.nsbmd'), sharedGroup)

  for (const suffix of ['.carc', 'Tex.carc', 'D.carc', 'DTex.carc']) {
    assert.equal(groupOf(`data/Course/mario_course${suffix}#course_model.nsbmd`), 'Mario Circuit')
    assert.equal(groupOf(`data/Course/mansion_course${suffix}#a`), "Luigi's Mansion")
    assert.equal(groupOf(`data/Course/Award${suffix}#a`), 'Award ceremony')
    assert.equal(groupOf(`data/Course/StaffRoll${suffix}#a`), 'Staff roll')
    assert.equal(groupOf(`data/Course/StaffRollTrue${suffix}#a`), 'Staff roll')
    assert.equal(groupOf(`data/Course/MR_stage3${suffix}#a`), 'Mission arena 3')
  }

  assert.equal(groupOf('data/Course/koopa_course.carc#a'), 'Bowser Castle')
  assert.equal(groupOf('data/Course/old_koopa_agb.carc#a'), 'GBA Bowser Castle 2')
  assert.equal(groupOf('data/Course/mini_stage1.carc#a'), 'Nintendo DS')
  assert.equal(groupOf('data/Course/mini_block_64.carc#a'), 'N64 Block Fort')
  assert.equal(groupOf('data/Course/mini_dokan_gc.carc#a'), 'GCN Pipe Plaza')
  assert.equal(groupOf('data/Course/test_circle.carc#a'), 'Unused courses')
  assert.equal(groupOf('data/Course/unknown.bin'), 'Unused courses')

  assert.deepEqual(
    courses.map(c => c.cup),
    ['Mushroom', 'Flower', 'Star', 'Special', 'Shell', 'Banana', 'Leaf', 'Lightning', 'Battle', 'Other'],
  )
  for (const gp of courses.slice(0, 8)) assert.equal(gp.courses.length, 4)
  assert.equal(courses[8].courses.length, 6)
  assert.equal(courses[9].courses.length, 7)
})

test('standard kart colours and emblem backgrounds follow the running game', async () => {
  const own = paletteBytes([bgr555(1, 2, 3), bgr555(31, 0, 0)])
  const texels = new Uint8Array(32).fill(0x10) // alternates colour 0 and colour 1
  const nsbtx = (name, extra = {}) => buildNitro3d('BTX0', [
    buildTex0({ textures: [{ name, width: 8, height: 8, format: 3, texels, ...extra }], palettes: [{ name: 'p', data: own }] }),
  ])
  // Different rows at both ends, one repeated row and empty rows between them.
  const row = color => { const r = new Uint8Array(32); r.set(paletteBytes([0, color])); return r }
  const [green, blue, white] = [bgr555(0, 31, 0), bgr555(0, 0, 31), bgr555(31, 31, 31)]
  const nclr = concat([new Uint8Array(0x28), row(green), row(blue), row(green), new Uint8Array(12 * 32), row(white)])
  const files = [
    { path: 'data/K.carc#kart/palette/kart_a.NCLR', bytes: nclr },
    {
      path: 'data/K.carc#kart/mario/kart_MR_a.nsbtx',
      bytes: buildNitro3d('BTX0', [
        buildTex0({
          textures: ['kart_MR_a', 'other'].map((name, i) => ({ name, width: 8 << i, height: 8, format: 3, texels: new Uint8Array(32 << i).fill(0x10) })),
          palettes: [{ name: 'p', data: own }],
        }),
      ]),
    },
    { path: 'data/K.carc#kart/mario/kart_MR_b.nsbtx', bytes: nsbtx('kart_MR_b', { width: 16, texels: new Uint8Array(64).fill(1) }) },
    { path: 'data/K.carc#kart/mario/kart_MR_c.nsbtx', bytes: nsbtx('emblem', { width: 32, texels: new Uint8Array(128).fill(1) }) },
    { path: 'data/K.carc#emblem/MR_emblem.nsbtx', bytes: nsbtx('emblem', { c0: 1 }) },
    { path: 'data/K.carc#emblem/TeamRed_emblem.nsbtx', bytes: nsbtx('teamR', { c0: 1 }) },
    { path: 'data/K.carc#emblem/TeamBlue_emblem.nsbtx', bytes: nsbtx('teamB', { c0: 1 }) },
  ]
  const { textures, skipped } = await extractTextures(files, groupOf, sharedGroup, gameVariants({ files, program: new Uint8Array(0) }))
  assert.deepEqual(skipped, [])
  const changed = textures.filter(t => t.pairing === 'recolour')
  const pixels = name => changed.filter(t => t.name === name).map(t => [...t.source.data.subarray(0, 8)].join()).sort()
  assert.deepEqual(pixels('kart_MR_a'), ['0,0,0,255,0,0,255,255', '0,0,0,255,0,255,0,255', '0,0,0,255,255,255,255,255'])
  assert.deepEqual(pixels('emblem'), ['255,255,255,255,255,0,0,255'])
  assert.deepEqual(pixels('teamR'), ['255,8,8,255,255,0,0,255'])
  assert.deepEqual(pixels('teamB'), ['8,49,255,255,255,0,0,255'])
  assert.equal(changed.length, 6)

  const plain = await extractTextures(files, groupOf, sharedGroup)
  assert.deepEqual([...plain.textures.find(t => t.name === 'emblem' && t.source.width === 8).source.data.subarray(0, 8)], [0, 0, 0, 0, 255, 0, 0, 255])
  assert.equal(plain.textures.some(t => t.pairing === 'recolour'), false)
})

const solid = (width, value) => new Uint8Array(width * 2).fill(value) // 2 bits per pixel, 8 pixels high
const twoColors = paletteBytes([bgr555(31, 0, 0), bgr555(0, 31, 0), bgr555(0, 0, 31), bgr555(31, 31, 31)])
const wrapsOf = async (files, groupFn = () => 'G') => {
  const { textures, skipped } = await extractTextures(files, groupFn, 'Shared')
  assert.deepEqual(skipped, [])
  return Object.fromEntries(textures.map(t => [t.name, `${t.wrap.x}/${t.wrap.y}`]))
}

test('later frames of an animated texture tile like the material they are drawn with', async () => {
  const frames = ['sea.1', 'sea.2', 'sea.3']
  const model = buildNitro3d('BMD0', [
    buildMdl0([
      { name: 'mat0', texture: 'sea.1', palette: 'p', wrapX: 'repeat', wrapY: 'mirror' },
      { name: 'mat1', texture: 'still', palette: 'p', wrapX: 'clamp', wrapY: 'clamp' },
    ]),
    buildTex0({
      textures: [...frames, 'still', 'loose'].map((name, i) => ({ name, width: 8 << i, height: 8, format: 2, texels: solid(8 << i, 0x55) })),
      palettes: [{ name: 'p', data: twoColors }],
    }),
  ])
  // Another model in another group has a material of the same name.
  const other = buildNitro3d('BMD0', [buildMdl0([{ name: 'mat0', texture: 'x', palette: 'p', wrapX: 'repeat', wrapY: 'repeat' }])])
  const animation = buildBtp0(frames.map(texture => ({ texture, palette: 'p' })))
  const files = [
    { path: 'g/sea.nsbtp', bytes: animation },
    { path: 'h/other.nsbmd', bytes: other },
    { path: 'g/sea.nsbmd', bytes: model },
  ]
  assert.deepEqual(await wrapsOf(files, path => path[0]), {
    'sea.1': 'repeat/mirror', 'sea.2': 'repeat/mirror', 'sea.3': 'repeat/mirror', still: 'clamp/clamp', loose: 'clamp/clamp',
  })
})

test('repeat wins over mirror, and the model with the same file name wins over others', async () => {
  const material = (name, texture, wrapX, wrapY) => ({ name, texture, palette: 'p', wrapX, wrapY })
  const texture = name => buildTex0({ textures: [{ name, width: 8, height: 8, format: 2, texels: solid(8, 0x55) }], palettes: [{ name: 'p', data: twoColors }] })
  const model = (...materials) => buildNitro3d('BMD0', [buildMdl0(materials)])

  const both = [
    { path: 'a.nsbmd', bytes: model(material('m1', 't', 'mirror', 'repeat'), material('m2', 't', 'repeat', 'mirror')) },
    { path: 'a.nsbtx', bytes: buildNitro3d('BTX0', [texture('t')]) },
  ]
  assert.deepEqual(await wrapsOf(both), { t: 'repeat/repeat' })

  const named = [
    { path: 'Menu.carc#kart/one.nsbmd', bytes: model(material('m', 'face', 'clamp', 'repeat')) },
    { path: 'K.carc#kart/one.nsbmd', bytes: model(material('m', 'face', 'mirror', 'clamp')) },
    { path: 'K.carc#kart/two.nsbmd', bytes: model(material('m1', 'face', 'mirror', 'clamp'), material('m2', 'face', 'repeat', 'repeat')) },
    { path: 'K.carc#kart/one.nsbtx', bytes: buildNitro3d('BTX0', [texture('face')]) },
  ]
  assert.deepEqual(await wrapsOf(named), { face: 'mirror/clamp' })
  assert.deepEqual(await wrapsOf([...named.slice(0, 3), { ...named[3], path: 'K.carc#kart/three.nsbtx' }]), { face: 'repeat/repeat' })
})

test('damaged models, animations and particles are skipped one by one', async () => {
  const good = buildNitro3d('BTX0', [
    buildTex0({ textures: [{ name: 'ok', width: 8, height: 8, format: 2, texels: solid(8, 0x55) }], palettes: [{ name: 'p', data: twoColors }] }),
  ])
  const model = buildNitro3d('BMD0', [buildMdl0([{ name: 'm', texture: 'ok', palette: 'p', wrapX: 'repeat', wrapY: 'repeat' }])])
  const animation = buildBtp0([{ texture: 'ok', palette: 'p' }])
  // Keep the section sizes valid but point the first entry far outside the file.
  const breakEntry = bytes => {
    const out = bytes.slice()
    const section = new DataView(out.buffer).getUint32(16, true)
    const info = section + 8 + new DataView(out.buffer).getUint16(section + 8 + 6, true)
    out.set(u32le(0xffffff), info + 4)
    return out
  }
  const particle = { width: 8, height: 8, format: 2, texels: solid(8, 0xaa), palette: twoColors }
  const files = [
    { path: 'model', bytes: breakEntry(model) },
    { path: 'animation', bytes: breakEntry(animation) },
    { path: 'particles', bytes: buildSpa([{ ...particle, format: 0 }, particle]) },
    { path: 'good', bytes: good },
  ]
  const { textures, skipped } = await extractTextures(files, () => 'G')
  assert.deepEqual(textures.map(t => t.name).sort(), ['ok', 'particle_1'])
  assert.deepEqual(skipped.map(s => s.path), ['model', 'animation', 'particles'])
  assert.match(skipped[2].reason, /^particle_0: /)
})

test('every texture reads its own texels and palette, also behind others in the file', async () => {
  const other = paletteBytes([bgr555(7, 7, 7), bgr555(9, 0, 9), bgr555(3, 3, 3), bgr555(0, 9, 0), bgr555(3, 4, 5), bgr555(1, 1, 1)])
  const block = (value, count) => concat(Array.from({ length: count }, () => u32le(value)))
  const texture = (name, format, texels, extra = {}) => ({ name, width: 8, height: 8, format, texels, ...extra })
  const textures = [
    texture('a2', 2, solid(8, 0x00)), texture('b2', 2, solid(8, 0x55)),
    texture('a5', 5, block(0, 4), { indices4x4: concat(Array.from({ length: 4 }, () => u16le(0x8000))) }),
    texture('b5', 5, block(0xaaaaaaaa, 4), { indices4x4: concat(Array.from({ length: 4 }, () => u16le(0x8001))) }),
  ]
  const bytes = buildNitro3d('BMD0', [
    buildMdl0(textures.map(({ name }) => ({ name: `m${name}`, texture: name, palette: name[0] === 'a' ? 'first' : 'second' }))),
    buildTex0({ textures, palettes: [{ name: 'first', data: twoColors }, { name: 'second', data: other }] }),
  ])
  const found = await extractTextures([{ path: 'f', bytes }], () => 'G')
  assert.deepEqual(found.skipped, [])
  const first = Object.fromEntries(found.textures.map(t => [t.name, [...t.source.data.subarray(0, 4)]]))
  // a2 and a5 show the same red square, so they share one key.
  assert.deepEqual(first, { a2: [255, 0, 0, 255], b2: [74, 0, 74, 255], b5: [24, 33, 41, 255] })

  // A3I5 uses all 5 index bits.
  const palette = paletteBytes(Array.from({ length: 32 }, (_, i) => bgr555(i, 0, 0)))
  assert.deepEqual([...decodeTexture(1, 1, 1, 0, new Uint8Array([(7 << 5) | 17]), palette)], [140, 0, 0, 255])

  // 8-bit textures reach all 256 colours of their palette.
  const wide = paletteBytes(Array.from({ length: 256 }, (_, i) => (i === 255 ? bgr555(1, 2, 3) : 0)))
  const eight = buildNitro3d('BTX0', [buildTex0({ textures: [texture('t', 4, new Uint8Array(64).fill(255))], palettes: [{ name: 'p', data: wide }] })])
  assert.deepEqual([...(await extractTextures([{ path: 'f', bytes: eight }], () => 'G')).textures[0].source.data.subarray(0, 4)], [8, 16, 24, 255])

  // A file that declares more sections than any real one is skipped.
  const manySections = eight.slice()
  manySections.set(u16le(17), 14)
  assert.match((await extractTextures([{ path: 'f', bytes: manySections }], () => 'G')).skipped[0].reason, /too many sections/)

  // Shared particle texels with an index above 63, and transparent colour 0.
  const particle = { width: 8, height: 8, format: 2, texels: solid(8, 0x55), palette: twoColors }
  const spa = Array.from({ length: 70 }, () => particle)
  spa[65] = { ...particle, texels: solid(8, 0x04), c0: 1 }
  spa[69] = { width: 8, height: 8, format: 2, texels: new Uint8Array(0), palette: other, sharedIndex: 65, c0: 1 }
  const particles = await extractTextures([{ path: 's', bytes: buildSpa(spa) }], () => 'G')
  assert.deepEqual([...particles.textures.find(t => t.name === 'particle_69').source.data.subarray(0, 8)], [0, 0, 0, 0, 74, 0, 74, 255])
})

test('texture data and references far beyond a real game are refused', async () => {
  const limit = pattern => err => err instanceof RomLimitError && pattern.test(err.message)
  const huge = { width: 1024, height: 1024, format: 2, texels: new Uint8Array(1 << 18), palette: twoColors }
  const copy = { ...huge, texels: new Uint8Array(0), sharedIndex: 0 }
  const spa = buildSpa([huge, ...Array.from({ length: 64 }, () => copy)])
  await assert.rejects(extractTextures([{ path: 's', bytes: spa }], () => 'G'), limit(/texture data/))

  const animation = buildBtp0(Array.from({ length: 65535 }, () => ({ texture: 't', palette: 'p' })))
  const files = Array.from({ length: 31 }, (_, i) => ({ path: `a${i}`, bytes: animation }))
  await assert.rejects(extractTextures(files, () => 'G'), limit(/texture references/))

  const numbered = (_, i) => {
    const texels = solid(8, 0)
    texels.set(u16le(i))
    return { width: 8, height: 8, format: 2, texels, palette: twoColors }
  }
  await assert.rejects(extractTextures([{ path: 's', bytes: buildSpa(Array.from({ length: 8193 }, numbered)) }], () => 'G'), limit(/8192 textures/))
  assert.equal((await extractTextures([{ path: 's', bytes: buildSpa(Array.from({ length: 8192 }, numbered)) }], () => 'G')).textures.length, 8192)
})

test('many files that share texture and material names stay fast', async () => {
  const modes = ['clamp', 'mirror', 'repeat']
  const model = buildNitro3d('BMD0', [
    buildMdl0(Array.from({ length: 200 }, (_, i) => ({ name: 'm', texture: 'x', palette: `p${i}`, wrapX: modes[i % 3], wrapY: modes[(i >> 2) % 3] }))),
  ])
  const animation = buildBtp0(Array.from({ length: 200 }, (_, i) => ({ texture: 'x', palette: `q${i}` })))
  const textures = buildNitro3d('BTX0', [
    buildTex0({ textures: Array.from({ length: 200 }, () => ({ name: 'x', width: 8, height: 8, format: 2, texels: solid(8, 0x55) })), palettes: ['a', 'b'].map(name => ({ name, data: twoColors })) }),
  ])
  const files = [
    ...Array.from({ length: 1500 }, (_, i) => ({ path: `m${i}`, bytes: model })),
    ...Array.from({ length: 1500 }, (_, i) => ({ path: `a${i}`, bytes: animation })),
    ...Array.from({ length: 100 }, (_, i) => ({ path: `t${i}`, bytes: textures })),
  ]
  const start = performance.now()
  const { skipped } = await extractTextures(files, () => 'G')
  assert.equal(skipped.length, 20_000)
  assert.ok(performance.now() - start < 10_000)
})

test('R.O.B. gets the four palettes stored in the program', async () => {
  const grey = (...rest) => { const p = new Uint8Array(32); p.set(paletteBytes([0, 0x18c6, ...rest])); return p }
  const rows = [grey(0x318c, 1), grey(0x45ad, 2), grey(0x318c, 3), grey(0x318c, 4)]
  const program = concat([new Uint8Array(64), grey(0x318c, 9), new Uint8Array(4), ...rows, new Uint8Array(8)])
  const file = (path, name, second) => ({
    path,
    bytes: buildNitro3d('BTX0', [
      buildTex0({
        textures: [{ name, width: 8, height: 8, format: 3, texels: new Uint8Array(32).fill(0x33) }],
        palettes: [{ name: 'p', data: paletteBytes([0, second, 0x318c, bgr555(31, 0, 0)]) }],
      }),
    ]),
  })
  const files = [
    file('K.carc#character/robo/E_RB.nsbtx', 'E_RB_main', 0x18c6),
    file('K.carc#kart/robo/kart_RB_c.nsbtx', 'kart_RB_c', 0x18c6),
    file('K.carc#character/robo/P_RB.nsbtx', 'P_main', 0x18c6),
    file('Menu.carc#kart/robo/kart_RB_b.nsbtx', 'kart_RB_b', 0x042c),
    file('K.carc#character/mario/P_MR.nsbtx', 'P_main', 0x18c6),
  ]
  const seen = []
  const variants = gameVariants({ files, program })
  await extractTextures(files, groupOf, sharedGroup, (path, name, palette) => {
    const found = variants(path, name, palette)
    seen.push([path.split('#')[1], ...found.map(v => rows.findIndex(r => r.every((b, i) => b === v.palette[i])))])
    return found
  })
  assert.deepEqual(seen, [
    ['character/robo/E_RB.nsbtx', 0], ['kart/robo/kart_RB_c.nsbtx', 2], ['character/robo/P_RB.nsbtx', 3],
    ['kart/robo/kart_RB_b.nsbtx'], ['character/mario/P_MR.nsbtx'],
  ])
  assert.deepEqual(gameVariants({ files, program: program.subarray(0, 100) })('a/kart/robo/x.nsbtx', 'kart_RB_c', rows[2]), [])
})

test('all course names are where the game has them', () => {
  const group = name => groupOf(`data/Course/${name}.carc#a`)
  assert.deepEqual(
    ['mini_stage1', 'mini_stage2', 'mini_stage3', 'mini_stage4', 'mini_block_64', 'mini_dokan_gc'].map(group),
    ['Nintendo DS', 'Twilight House', 'Palm Shore', 'Tart Top', 'N64 Block Fort', 'GCN Pipe Plaza'],
  )
  assert.deepEqual([1, 2, 3, 4].map(i => group(`MR_stage${i}`)), [1, 2, 3, 4].map(i => `Mission arena ${i}`))
  // Course files in the order of the game's course numbers.
  const files = `cross bank beach mansion desert town pinball ridge snow clock mario airship stadium garden koopa rainbow`
    .split(' ').map(n => `${n}_course`)
    .concat(`mario_sfc momo_64 peach_agb luigi_gc donut_sfc frappe_64 koopa_agb baby_gc noko_sfc choco_64 luigi_agb kinoko_gc choco_sfc hyudoro_64 sky_agb yoshi_gc`
      .split(' ').map(n => `old_${n}`))
  assert.deepEqual(files.map(group), courses.slice(0, 8).flatMap(c => c.courses))
})
