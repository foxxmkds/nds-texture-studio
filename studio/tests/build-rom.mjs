// Independent synthetic DS ROM / Nitro format builder for tests.
// Written directly from the binary format specs; imports nothing from ../src/.

export function concat(parts) {
  let total = 0
  for (const p of parts) total += p.length
  const out = new Uint8Array(total)
  let off = 0
  for (const p of parts) {
    out.set(p, off)
    off += p.length
  }
  return out
}

export function padTo(bytes, align) {
  const rem = bytes.length % align
  if (rem === 0) return bytes
  const out = new Uint8Array(bytes.length + (align - rem))
  out.set(bytes)
  return out
}

export function u16le(v) {
  return new Uint8Array([v & 0xff, (v >>> 8) & 0xff])
}

export function u32le(v) {
  return new Uint8Array([v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff])
}

export function ascii(str, fixedLength) {
  const len = fixedLength ?? str.length
  const out = new Uint8Array(len)
  const n = Math.min(str.length, len)
  for (let i = 0; i < n; i++) out[i] = str.charCodeAt(i) & 0xff
  return out
}

export function bgr555(r5, g5, b5, alpha = 0) {
  return (r5 & 31) | ((g5 & 31) << 5) | ((b5 & 31) << 10) | (alpha ? 0x8000 : 0)
}

export function paletteBytes(colors) {
  const out = new Uint8Array(colors.length * 2)
  for (let i = 0; i < colors.length; i++) {
    out[2 * i] = colors[i] & 0xff
    out[2 * i + 1] = (colors[i] >>> 8) & 0xff
  }
  return out
}

export function c5(v) {
  return (v << 3) | (v >>> 2)
}

export function rgba555(r5, g5, b5, a = 255) {
  return [c5(r5 & 31), c5(g5 & 31), c5(b5 & 31), a]
}

function findBestMatch(input, pos, maxLen) {
  const maxDist = Math.min(pos, 4096)
  const cap = Math.min(maxLen, input.length - pos)
  let bestLen = 0
  let bestDist = 0
  for (let dist = 1; dist <= maxDist; dist++) {
    let len = 0
    while (len < cap && input[pos - dist + len] === input[pos + len]) len++
    if (len > bestLen) {
      bestLen = len
      bestDist = dist
      if (bestLen === cap) break
    }
  }
  return { len: bestLen, dist: bestDist }
}

export function encodeLz10(input) {
  const out = [0x10, input.length & 0xff, (input.length >>> 8) & 0xff, (input.length >>> 16) & 0xff]
  let pos = 0
  while (pos < input.length) {
    const flagIndex = out.length
    out.push(0)
    let flags = 0
    for (let bit = 7; bit >= 0 && pos < input.length; bit--) {
      const { len, dist } = findBestMatch(input, pos, 18)
      if (len >= 3) {
        flags |= 1 << bit
        const d = dist - 1
        out.push((((len - 3) & 0x0f) << 4) | ((d >>> 8) & 0x0f))
        out.push(d & 0xff)
        pos += len
      } else {
        out.push(input[pos++])
      }
    }
    out[flagIndex] = flags
  }
  return new Uint8Array(out)
}

export function encodeLz11(input) {
  const out = [0x11, input.length & 0xff, (input.length >>> 8) & 0xff, (input.length >>> 16) & 0xff]
  let pos = 0
  while (pos < input.length) {
    const flagIndex = out.length
    out.push(0)
    let flags = 0
    for (let bit = 7; bit >= 0 && pos < input.length; bit--) {
      const { len, dist } = findBestMatch(input, pos, 65808)
      if (len >= 3) {
        flags |= 1 << bit
        const d = dist - 1
        if (len <= 16) {
          out.push((((len - 1) & 0x0f) << 4) | ((d >>> 8) & 0x0f))
          out.push(d & 0xff)
        } else if (len <= 272) {
          const m = len - 0x11
          out.push((m >>> 4) & 0x0f)
          out.push(((m & 0x0f) << 4) | ((d >>> 8) & 0x0f))
          out.push(d & 0xff)
        } else {
          const m = len - 0x111
          out.push(0x10 | ((m >>> 12) & 0x0f))
          out.push((m >>> 4) & 0xff)
          out.push(((m & 0x0f) << 4) | ((d >>> 8) & 0x0f))
          out.push(d & 0xff)
        }
        pos += len
      } else {
        out.push(input[pos++])
      }
    }
    out[flagIndex] = flags
  }
  return new Uint8Array(out)
}

// Compresses the main program from the end backwards. The first `keep` bytes stay plain.
export function encodeProgram(input, keep) {
  const back = input.slice(keep).reverse()
  const stream = []
  let pos = 0
  while (pos < back.length) {
    const flagIndex = stream.length
    stream.push(0)
    for (let bit = 7; bit >= 0 && pos < back.length; bit--) {
      let best = 0
      let dist = 0
      for (let d = 3; d <= Math.min(pos, 4098); d++) {
        let len = 0
        while (len < 18 && pos + len < back.length && back[pos + len] === back[pos + len - d]) len++
        if (len > best) [best, dist] = [len, d]
      }
      if (best >= 3) {
        stream[flagIndex] |= 1 << bit
        stream.push(((best - 3) << 4) | ((dist - 3) >>> 8), (dist - 3) & 0xff)
        pos += best
      } else stream.push(back[pos++])
    }
  }
  const packed = stream.length + 8
  return concat([
    input.slice(0, keep),
    new Uint8Array(stream).reverse(),
    u32le(packed | (8 << 24)),
    u32le(input.length - keep - packed),
  ])
}

// Builds a DS File Name Table (FNT) and returns { fnt, ordered } where ordered
// lists the entries in file-ID order starting at firstFileId.
export function buildFnt(entries, firstFileId = 0) {
  const dirs = [{ id: 0xf000, parent: 0, files: [], subdirs: new Map() }]
  for (const entry of entries) {
    const parts = entry.path.split('/')
    let dir = dirs[0]
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i]
      let child = dir.subdirs.get(seg)
      if (!child) {
        child = { id: 0xf000 + dirs.length, parent: dir.id, files: [], subdirs: new Map() }
        dirs.push(child)
        dir.subdirs.set(seg, child)
      }
      dir = child
    }
    dir.files.push({ name: parts[parts.length - 1], entry })
  }

  const ordered = []
  const subtables = []
  const firstIds = []
  let nextId = firstFileId

  for (const dir of dirs) {
    firstIds.push(nextId)
    const parts = []
    for (const f of dir.files) {
      ordered.push(f.entry)
      nextId++
      parts.push(new Uint8Array([f.name.length]), ascii(f.name))
    }
    for (const [name, child] of dir.subdirs) {
      parts.push(new Uint8Array([0x80 | name.length]), ascii(name), u16le(child.id))
    }
    parts.push(new Uint8Array([0]))
    subtables.push(concat(parts))
  }

  const mainTable = []
  let subOff = dirs.length * 8
  for (let i = 0; i < dirs.length; i++) {
    mainTable.push(u32le(subOff), u16le(firstIds[i]), u16le(i === 0 ? dirs.length : dirs[i].parent))
    subOff += subtables[i].length
  }

  return { fnt: concat([...mainTable, ...subtables]), ordered }
}

export function buildNarc(entries, options = {}) {
  const { named = true, order = ['BTAF', 'BTNF', 'GMIF'] } = options
  let ordered = entries
  let btnfBody
  if (named) {
    const built = buildFnt(entries, 0)
    ordered = built.ordered
    btnfBody = padTo(built.fnt, 4)
  } else {
    // Standard nameless NARC BTNF: subtable offset 4, first file 0, dir count 1.
    btnfBody = concat([u32le(4), u16le(0), u16le(1)])
  }

  const btafEntries = [u16le(ordered.length), u16le(0)]
  const gmifParts = []
  let gmifOff = 0
  for (const item of ordered) {
    const start = gmifOff
    const end = start + item.bytes.length
    btafEntries.push(u32le(start), u32le(end))
    const padded = padTo(item.bytes, 4)
    gmifParts.push(padded)
    gmifOff += padded.length
  }

  const bodies = {
    BTAF: concat(btafEntries),
    BTNF: btnfBody,
    GMIF: concat(gmifParts),
  }

  const sections = order.map(magic => {
    const body = bodies[magic]
    return concat([ascii(magic, 4), u32le(8 + body.length), body])
  })

  const payload = concat(sections)
  const header = concat([
    ascii('NARC', 4),
    u16le(0xfffe),
    u16le(0x0100),
    u32le(16 + payload.length),
    u16le(16),
    u16le(sections.length),
  ])
  return concat([header, payload])
}

export function buildDict(entries, stride) {
  const count = entries.length
  const totalSize = 8 + 4 + count * stride + count * 16
  const parts = [
    new Uint8Array([0, count]),
    u16le(totalSize),
    u16le(8),
    u16le(8),
    u16le(stride),
    u16le(4 + count * stride),
  ]
  for (const [, payload] of entries) {
    if (payload.length !== stride) throw new Error(`Expected stride ${stride}, got ${payload.length}`)
    parts.push(payload)
  }
  for (const [name] of entries) parts.push(ascii(name, 16))
  return concat(parts)
}

export function buildNitro3d(magic, sections) {
  const headerSize = 16
  const tableSize = 4 * sections.length
  const padded = sections.map(s => padTo(s, 4))
  let off = headerSize + tableSize
  const offsets = []
  for (const s of padded) {
    offsets.push(u32le(off))
    off += s.length
  }
  return concat([
    ascii(magic, 4),
    u16le(0xfeff),
    u16le(0x0002),
    u32le(off),
    u16le(headerSize),
    u16le(sections.length),
    ...offsets,
    ...padded,
  ])
}

function wrapBits(wrapX, wrapY, shift) {
  let flags = 0
  if (wrapX === 'repeat') flags |= 1 << shift
  else if (wrapX === 'mirror') flags |= (1 << shift) | (1 << (shift + 2))
  if (wrapY === 'repeat') flags |= 1 << (shift + 1)
  else if (wrapY === 'mirror') flags |= (1 << (shift + 1)) | (1 << (shift + 3))
  return flags >>> 0
}

export function buildMdl0(materials) {
  const texGroups = new Map()
  const palGroups = new Map()
  for (let i = 0; i < materials.length; i++) {
    const m = materials[i]
    if (m.texture !== undefined) {
      if (!texGroups.has(m.texture)) texGroups.set(m.texture, [])
      texGroups.get(m.texture).push(i)
    }
    if (m.palette !== undefined) {
      if (!palGroups.has(m.palette)) palGroups.set(m.palette, [])
      palGroups.get(m.palette).push(i)
    }
  }

  // Compute sizes first so all mb-relative offsets are exact.
  const matDictSize = 12 + materials.length * (4 + 16)
  const texDictSize = 12 + texGroups.size * (4 + 16)
  const palDictSize = 12 + palGroups.size * (4 + 16)

  const texDictOff = 4 + matDictSize
  const palDictOff = texDictOff + texDictSize
  let cursor = palDictOff + palDictSize

  const indexParts = []
  const texEntries = []
  for (const [name, ids] of texGroups) {
    texEntries.push([name, concat([u16le(cursor), new Uint8Array([ids.length, 0])])])
    indexParts.push(new Uint8Array(ids))
    cursor += ids.length
  }
  const palEntries = []
  for (const [name, ids] of palGroups) {
    palEntries.push([name, concat([u16le(cursor), new Uint8Array([ids.length, 0])])])
    indexParts.push(new Uint8Array(ids))
    cursor += ids.length
  }

  const alignPad = (4 - (cursor % 4)) % 4
  if (alignPad) {
    indexParts.push(new Uint8Array(alignPad))
    cursor += alignPad
  }

  const matStructs = []
  const matDictEntries = []
  for (const m of materials) {
    matDictEntries.push([m.name, u32le(cursor)])
    const struct = new Uint8Array(44)
    const flags = m.rawFlags !== undefined ? m.rawFlags : wrapBits(m.wrapX ?? 'clamp', m.wrapY ?? 'clamp', 16)
    struct.set(u32le(flags), 0x14)
    matStructs.push(struct)
    cursor += 44
  }

  const matBlock = concat([
    u16le(texDictOff),
    u16le(palDictOff),
    buildDict(matDictEntries, 4),
    buildDict(texEntries, 4),
    buildDict(palEntries, 4),
    ...indexParts,
    ...matStructs,
  ])

  const modelDictSize = 12 + 1 * (4 + 16)
  const mo = 8 + modelDictSize
  const modelHeader = concat([u32le(0), u32le(0), u32le(12)])
  const modelDict = buildDict([['model', u32le(mo)]], 4)
  const body = concat([modelDict, modelHeader, matBlock])
  return concat([ascii('MDL0', 4), u32le(8 + body.length), body])
}

export function buildTex0({ textures = [], palettes = [] }) {
  const normalParts = []
  let normalOff = 0
  const tex4x4Parts = []
  let tex4x4Off = 0
  const idx4x4Parts = []

  const texDictEntries = []
  for (const t of textures) {
    const wShift = Math.log2(t.width / 8)
    const hShift = Math.log2(t.height / 8)
    let dataOff
    if (t.format === 5) {
      dataOff = tex4x4Off
      const paddedTex = padTo(t.texels, 8)
      tex4x4Parts.push(paddedTex)
      tex4x4Off += paddedTex.length
      const expectedIdxLen = paddedTex.length / 2
      const idx = t.indices4x4 ?? new Uint8Array(0)
      if (idx.length === expectedIdxLen) {
        idx4x4Parts.push(idx)
      } else {
        const paddedIdx = new Uint8Array(Math.max(idx.length, expectedIdxLen))
        paddedIdx.set(idx)
        idx4x4Parts.push(paddedIdx)
      }
    } else {
      dataOff = normalOff
      const paddedTex = padTo(t.texels, 8)
      normalParts.push(paddedTex)
      normalOff += paddedTex.length
    }
    const flags =
      (((dataOff / 8) & 0xffff) |
        ((wShift & 7) << 20) |
        ((hShift & 7) << 23) |
        ((t.format & 7) << 26) |
        ((t.c0 ? 1 : 0) << 29)) >>>
      0
    texDictEntries.push([t.name, concat([u32le(flags), u32le(0)])])
  }

  const palParts = []
  let palOff = 0
  const palDictEntries = []
  for (const p of palettes) {
    palDictEntries.push([p.name, concat([u16le(palOff / 8), u16le(0)])])
    const paddedPal = padTo(p.data, 8)
    palParts.push(paddedPal)
    palOff += paddedPal.length
  }

  const texDict = padTo(buildDict(texDictEntries, 8), 4)
  const palDict = padTo(buildDict(palDictEntries, 4), 4)
  const normalData = concat(normalParts)
  const tex4x4Data = concat(tex4x4Parts)
  const idx4x4Data = concat(idx4x4Parts)
  const palData = concat(palParts)

  const headerSize = 60
  const texDictOff = headerSize
  const palDictOff = texDictOff + texDict.length
  const texBase = palDictOff + palDict.length
  const tex4x4Base = texBase + normalData.length
  const idx4x4Base = tex4x4Base + tex4x4Data.length
  const palBase = idx4x4Base + idx4x4Data.length
  const totalSize = palBase + palData.length

  const header = new Uint8Array(headerSize)
  header.set(ascii('TEX0', 4), 0)
  header.set(u32le(totalSize), 4)
  header.set(u16le(texDictOff), 14)
  header.set(u32le(texBase), 20)
  header.set(u32le(tex4x4Base), 36)
  header.set(u32le(idx4x4Base), 40)
  header.set(u32le(palDictOff), 52)
  header.set(u32le(palBase), 56)

  return concat([header, texDict, palDict, normalData, tex4x4Data, idx4x4Data, palData])
}

export function buildBtp0(frames) {
  const texNames = []
  const palNames = []
  const keyframeParts = []

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i]
    let ti = texNames.indexOf(f.texture)
    if (ti === -1) {
      ti = texNames.length
      texNames.push(f.texture)
    }
    let pi = 255
    if (f.palette !== null && f.palette !== undefined) {
      pi = palNames.indexOf(f.palette)
      if (pi === -1) {
        pi = palNames.length
        palNames.push(f.palette)
      }
    }
    keyframeParts.push(u16le(i), new Uint8Array([ti, pi]))
  }

  const trackDictSize = 12 + 1 * (8 + 16)
  const framesOff = 12 + trackDictSize
  const keyframeBytes = concat(keyframeParts)
  const texNamesOff = framesOff + keyframeBytes.length
  const texNameBytes = concat(texNames.map(n => ascii(n, 16)))
  const palNamesOff = texNamesOff + texNameBytes.length
  const palNameBytes = concat(palNames.map(n => ascii(n, 16)))

  const trackEntry = concat([u16le(frames.length), u16le(0), u16le(0), u16le(framesOff)])
  const trackDict = buildDict([['mat0', trackEntry]], 8)

  const animHeader = concat([
    ascii('M\0PT', 4),
    u16le(frames.length),
    new Uint8Array([texNames.length, palNames.length]),
    u16le(texNamesOff),
    u16le(palNamesOff),
  ])
  const animBlock = concat([animHeader, trackDict, keyframeBytes, texNameBytes, palNameBytes])

  const animDictSize = 12 + 1 * (4 + 16)
  const base = 8 + animDictSize
  const animDict = buildDict([['anim', u32le(base)]], 4)
  const patBody = concat([animDict, animBlock])
  const pat0 = concat([ascii('PAT0', 4), u32le(8 + patBody.length), patBody])
  return buildNitro3d('BTP0', [pat0])
}

export function buildSpa(entries) {
  const blocks = entries.map(e => {
    const wShift = Math.log2(e.width / 8)
    const hShift = Math.log2(e.height / 8)
    let flags =
      (e.format & 15) |
      ((wShift & 15) << 4) |
      ((hShift & 15) << 8) |
      wrapBits(e.wrapX ?? 'clamp', e.wrapY ?? 'clamp', 12) |
      ((e.c0 ? 1 : 0) << 16)
    if (e.sharedIndex !== undefined) {
      flags |= (1 << 17) | ((e.sharedIndex & 255) << 18)
    }
    const texels = e.texels ?? new Uint8Array(0)
    const palette = e.palette ?? new Uint8Array(0)
    const texPadded = padTo(texels, 4)
    const palPadded = padTo(palette, 4)
    const palOff = 32 + texPadded.length
    const blockSize = 32 + texPadded.length + palPadded.length
    const hdr = new Uint8Array(32)
    hdr.set(ascii(' TPS', 4), 0)
    hdr.set(u32le(flags >>> 0), 4)
    hdr.set(u32le(texels.length), 8)
    hdr.set(u32le(palOff), 12)
    hdr.set(u32le(palette.length), 16)
    hdr.set(u32le(blockSize), 28)
    return concat([hdr, texPadded, palPadded])
  })

  const header = new Uint8Array(32)
  header.set(ascii(' APS', 4), 0)
  header.set(ascii('12_1', 4), 4)
  header.set(u16le(entries.length), 10)
  header.set(u32le(32), 24)
  return concat([header, ...blocks])
}

export function buildRom({ title = 'SYNTHMKDS', code = 'AMCE', files, overlays = [], program = new Uint8Array(0) }) {
  const { fnt, ordered } = buildFnt(files, overlays.length)
  const fntPadded = padTo(fnt, 4)

  const headerSize = 0x200
  const ov9Off = overlays.length > 0 ? headerSize : 0
  const ov9Size = overlays.length * 32
  const fntOff = headerSize + ov9Size
  const fatOff = fntOff + fntPadded.length
  const totalFiles = overlays.length + ordered.length
  const fatSize = totalFiles * 8
  let dataCursor = fatOff + fatSize

  const fatParts = []
  const dataParts = []
  const ovParts = []

  for (let i = 0; i < overlays.length; i++) {
    const bytes = overlays[i]
    const start = dataCursor
    const end = start + bytes.length
    fatParts.push(u32le(start), u32le(end))
    const padded = padTo(bytes, 4)
    dataParts.push(padded)
    dataCursor += padded.length

    const ovEntry = new Uint8Array(32)
    ovEntry.set(u32le(i), 0)
    ovEntry.set(u32le(i), 24)
    ovParts.push(ovEntry)
  }

  for (const item of ordered) {
    const start = dataCursor
    const end = start + item.bytes.length
    fatParts.push(u32le(start), u32le(end))
    const padded = padTo(item.bytes, 4)
    dataParts.push(padded)
    dataCursor += padded.length
  }

  const header = new Uint8Array(headerSize)
  header.set(ascii(title, 12), 0x00)
  header.set(ascii(code, 4), 0x0c)
  header.set(u32le(dataCursor), 0x20)
  header.set(u32le(program.length), 0x2c)
  header.set(u32le(fntOff), 0x40)
  header.set(u32le(fnt.length), 0x44)
  header.set(u32le(fatOff), 0x48)
  header.set(u32le(fatSize), 0x4c)
  header.set(u32le(ov9Off), 0x50)
  header.set(u32le(ov9Size), 0x54)
  header.set(u32le(headerSize), 0x84)

  return concat([header, ...ovParts, fntPadded, ...fatParts, ...dataParts, program])
}

// Builds a complete synthetic Mario Kart DS ROM exercising every texture format,
// archive type, compression, wrap precedence rule, pairing rule, and SPA sharing.
export function buildSyntheticRom() {
  // Format 2 (2bpp, 8x8 = 16 bytes), c0=1: checkerboard of indices 0, 1, 2, 3
  const roadTex = new Uint8Array(16)
  for (let i = 0; i < 16; i++) roadTex[i] = 0b11_10_01_00
  const roadPal = paletteBytes([bgr555(31, 0, 0), bgr555(0, 31, 0), bgr555(0, 0, 31), bgr555(31, 31, 0)])

  // Format 3 (4bpp, 8x8 = 32 bytes), c0=0: indices 0..15 cycling
  const wallTex = new Uint8Array(32)
  for (let i = 0; i < 32; i++) wallTex[i] = ((i * 2) & 15) | ((((i * 2 + 1) & 15)) << 4)
  const wallPal = paletteBytes([bgr555(10, 20, 30), bgr555(30, 10, 5), bgr555(5, 25, 15), bgr555(20, 20, 20)])

  // Format 4 (8bpp, 8x8 = 64 bytes), c0=1: paired with both model and animation palettes
  const animTex = new Uint8Array(64)
  for (let i = 0; i < 64; i++) animTex[i] = i % 4
  const animModelPal = paletteBytes([bgr555(1, 1, 1), bgr555(31, 0, 0), bgr555(0, 31, 0), bgr555(0, 0, 31)])
  const animBtpPal = paletteBytes([bgr555(1, 1, 1), bgr555(0, 31, 31), bgr555(31, 0, 31), bgr555(31, 31, 31)])

  // Format 7 (Direct RGBA5551, 8x8 = 128 bytes)
  const directColors = []
  for (let i = 0; i < 64; i++) {
    directColors.push(i % 2 === 0 ? bgr555(31, 15, 0, 1) : bgr555(10, 20, 30, 0))
  }
  const directTex = paletteBytes(directColors)

  // Format 3 texture with explicit model pair AND name-matching decoy palettes
  const pairTex = new Uint8Array(32).fill(0x21)
  const pairExplicitPal = paletteBytes([bgr555(0, 0, 0), bgr555(31, 16, 8), bgr555(8, 16, 31)])
  const pairDecoyPal = paletteBytes([bgr555(0, 0, 0), bgr555(0, 31, 0), bgr555(31, 0, 0)])

  // Format 5 (4x4 compressed, 8x8 = 4 blocks = 16 bytes texels + 8 bytes indices), all 4 modes
  const f5Tex = concat([
    u32le(0xe4e4e4e4), // block 0: mode 0
    u32le(0xe4e4e4e4), // block 1: mode 1
    u32le(0xe4e4e4e4), // block 2: mode 2
    u32le(0xe4e4e4e4), // block 3: mode 3
  ])
  const f5Idx = concat([
    u16le((0 << 14) | 0), // mode 0, po=0
    u16le((1 << 14) | 0), // mode 1, po=0
    u16le((2 << 14) | 0), // mode 2, po=0
    u16le((3 << 14) | 0), // mode 3, po=0
  ])
  const f5Pal = paletteBytes([
    bgr555(31, 0, 16),
    bgr555(0, 31, 8),
    bgr555(12, 12, 12),
    bgr555(24, 8, 24),
  ])

  const marioMdl0 = buildMdl0([
    { name: 'm_road', texture: 'road', palette: 'road_pl', wrapX: 'repeat', wrapY: 'clamp' },
    { name: 'm_wall', texture: 'wall', palette: 'wall_pl', wrapX: 'mirror', wrapY: 'repeat' },
    // Mirror bits (18,19) set without repeat bits (16,17) must yield clamp/clamp.
    { name: 'm_mirror_only', texture: 'direct_tex', rawFlags: (1 << 18) | (1 << 19) },
    { name: 'm_anim', texture: 'anim_tex', palette: 'anim_model_pl', wrapX: 'repeat', wrapY: 'mirror' },
    { name: 'm_pair', texture: 'pair_only', palette: 'explicit_pl', wrapX: 'clamp', wrapY: 'clamp' },
  ])

  const marioTex0 = buildTex0({
    textures: [
      { name: 'road', width: 8, height: 8, format: 2, c0: 1, texels: roadTex },
      { name: 'wall', width: 8, height: 8, format: 3, c0: 0, texels: wallTex },
      { name: 'anim_tex', width: 8, height: 8, format: 4, c0: 1, texels: animTex },
      { name: 'direct_tex', width: 8, height: 8, format: 7, c0: 0, texels: directTex },
      { name: 'pair_only', width: 8, height: 8, format: 3, c0: 0, texels: pairTex },
      { name: 'f5_tex', width: 8, height: 8, format: 5, c0: 0, texels: f5Tex, indices4x4: f5Idx },
    ],
    palettes: [
      { name: 'road_pl', data: roadPal },
      { name: 'wall_pl', data: wallPal },
      { name: 'anim_model_pl', data: animModelPal },
      { name: 'anim_btp_pl', data: animBtpPal },
      { name: 'explicit_pl', data: pairExplicitPal },
      { name: 'pair_only', data: pairDecoyPal },
      { name: 'pair_only_pl', data: pairDecoyPal },
      { name: 'f5_tex_pl', data: f5Pal },
    ],
  })

  const marioBmd0 = buildNitro3d('BMD0', [marioMdl0, marioTex0])
  const marioBtp0 = buildBtp0([
    { texture: 'anim_tex', palette: 'anim_btp_pl' },
    { texture: 'anim_tex', palette: null },
  ])

  // Format 1 (A3I5, 8x8 = 64 bytes) with alpha 0 keeping non-zero RGB, paired via only-palette.
  const a3i5Tex = new Uint8Array(64)
  for (let i = 0; i < 64; i++) a3i5Tex[i] = ((i & 7) << 5) | (i & 3)
  const a3i5Pal = paletteBytes([bgr555(31, 10, 5), bgr555(5, 31, 10), bgr555(10, 5, 31), bgr555(20, 20, 0)])
  const onlyPalBtx0 = buildNitro3d('BTX0', [
    buildTex0({
      textures: [{ name: 'a3i5_tex', width: 8, height: 8, format: 1, c0: 0, texels: a3i5Tex }],
      palettes: [{ name: 'unrelated_single_pl', data: a3i5Pal }],
    }),
  ])

  // Format 6 (A5I3, 8x8 = 64 bytes) paired by name _pl, plus exact-name match and an unmatched texture.
  const a5i3Tex = new Uint8Array(64)
  for (let i = 0; i < 64; i++) a5i3Tex[i] = ((i & 31) << 3) | (i & 3)
  const a5i3Pal = paletteBytes([bgr555(28, 4, 12), bgr555(4, 28, 12), bgr555(12, 4, 28), bgr555(31, 31, 31)])
  const exactNameTex = new Uint8Array(16).fill(0x55)
  const exactNamePal = paletteBytes([bgr555(0, 0, 0), bgr555(15, 25, 31)])
  const nameBtx0 = buildNitro3d('BTX0', [
    buildTex0({
      textures: [
        { name: 'a5i3_tex', width: 8, height: 8, format: 6, c0: 0, texels: a5i3Tex },
        { name: 'exact_name', width: 8, height: 8, format: 2, c0: 0, texels: exactNameTex },
        { name: 'no_palette_tex', width: 8, height: 8, format: 2, c0: 0, texels: exactNameTex },
      ],
      palettes: [
        { name: 'a5i3_tex_pl', data: a5i3Pal },
        { name: 'exact_name', data: exactNamePal },
        { name: 'decoy_other', data: exactNamePal },
      ],
    }),
  ])

  // Second course with the SAME texture name 'road' but different pixels and wrap mode.
  const mansionRoadTex = new Uint8Array(16).fill(0xaa)
  const mansionRoadPal = paletteBytes([bgr555(0, 0, 0), bgr555(10, 0, 20), bgr555(20, 0, 31), bgr555(31, 10, 31)])
  const mansionBmd0 = buildNitro3d('BMD0', [
    buildMdl0([
      { name: 'm_road_mansion', texture: 'road', palette: 'm_road_pl', wrapX: 'clamp', wrapY: 'mirror' },
    ]),
    buildTex0({
      textures: [{ name: 'road', width: 8, height: 8, format: 2, c0: 0, texels: mansionRoadTex }],
      palettes: [{ name: 'm_road_pl', data: mansionRoadPal }],
    }),
  ])

  // SPA particle archive with shared texels and distinct palette.
  const partTex = new Uint8Array(64)
  for (let i = 0; i < 64; i++) partTex[i] = (7 << 5) | (i & 3)
  const partGarbageTex = new Uint8Array(64).fill(0xff)
  const partPal0 = paletteBytes([bgr555(31, 0, 0), bgr555(20, 0, 0), bgr555(10, 0, 0), bgr555(5, 0, 0)])
  const partPal1 = paletteBytes([bgr555(0, 0, 31), bgr555(0, 0, 20), bgr555(0, 0, 10), bgr555(0, 0, 5)])
  const spaBytes = buildSpa([
    { format: 1, width: 8, height: 8, wrapX: 'repeat', wrapY: 'mirror', texels: partTex, palette: partPal0 },
    {
      format: 1,
      width: 8,
      height: 8,
      wrapX: 'clamp',
      wrapY: 'repeat',
      sharedIndex: 0,
      texels: partGarbageTex,
      palette: partPal1,
    },
  ])

  // Nested archive inside nameless NARC: LZ10 -> NARC -> raw file.
  const nestedInner = buildNarc([{ path: 'leaf.bin', bytes: ascii('NESTED_OK') }], { named: true })
  const mainEffectNarc = buildNarc(
    [
      { path: 'fx.spa', bytes: spaBytes },
      { path: 'inner.carc', bytes: encodeLz10(nestedInner) },
    ],
    { named: false },
  )

  const marioNarc = buildNarc([
    { path: 'course_model.nsbmd', bytes: marioBmd0 },
    { path: 'sub/course_anim.nsbtp', bytes: marioBtp0 },
  ])
  const marioTexNarc = buildNarc(
    [
      { path: 'only.nsbtx', bytes: onlyPalBtx0 },
      { path: 'named.nsbtx', bytes: nameBtx0 },
    ],
    { named: true, order: ['GMIF', 'BTNF', 'BTAF'] },
  )
  const mansionNarc = buildNarc([{ path: 'mansion.nsbmd', bytes: mansionBmd0 }])

  // Looks like LZ10 header (0x10) but invalid stream — must be kept raw.
  const fakeLz = new Uint8Array([0x10, 0x20, 0x00, 0x00, 0xff, 0xff])

  // Overlay containing a valid BTX0 that must be ignored because overlays are not scanned.
  const overlayBytes = onlyPalBtx0

  const rom = buildRom({
    title: 'TESTMKDS',
    code: 'AMCE',
    overlays: [overlayBytes],
    files: [
      { path: 'data/Course/mario_course.carc', bytes: encodeLz10(marioNarc) },
      { path: 'data/Course/mario_courseTex.carc', bytes: encodeLz11(marioTexNarc) },
      { path: 'data/Course/mansion_course.carc', bytes: encodeLz10(mansionNarc) },
      { path: 'data/MainEffect.carc', bytes: mainEffectNarc },
      { path: 'data/raw_not_lz.bin', bytes: fakeLz },
    ],
  })

  return {
    rom,
    fakeLz,
    palettes: { roadPal, wallPal, animModelPal, animBtpPal, pairExplicitPal, pairDecoyPal, f5Pal, a3i5Pal, a5i3Pal, partPal0, partPal1 },
    texels: { roadTex, wallTex, animTex, directTex, pairTex, f5Tex, f5Idx, a3i5Tex, a5i3Tex, partTex },
  }
}
