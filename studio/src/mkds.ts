import type { RomContents } from './rom.ts'
import type { Variant, Variants } from './textures.ts'

export const sharedGroup = 'Karts, items and effects'
const unusedGroup = 'Unused courses'

export type Cup = { cup: string; courses: string[] }

const courseNames = new Map<string, string>([
  ['cross_course', 'Figure-8 Circuit'],
  ['bank_course', 'Yoshi Falls'],
  ['beach_course', 'Cheep Cheep Beach'],
  ['mansion_course', "Luigi's Mansion"],
  ['desert_course', 'Desert Hills'],
  ['town_course', 'Delfino Square'],
  ['pinball_course', 'Waluigi Pinball'],
  ['ridge_course', 'Shroom Ridge'],
  ['snow_course', 'DK Pass'],
  ['clock_course', 'Tick-Tock Clock'],
  ['mario_course', 'Mario Circuit'],
  ['airship_course', 'Airship Fortress'],
  ['stadium_course', 'Wario Stadium'],
  ['garden_course', 'Peach Gardens'],
  ['koopa_course', 'Bowser Castle'],
  ['rainbow_course', 'Rainbow Road'],
  ['old_mario_sfc', 'SNES Mario Circuit 1'],
  ['old_momo_64', 'N64 Moo Moo Farm'],
  ['old_peach_agb', 'GBA Peach Circuit'],
  ['old_luigi_gc', 'GCN Luigi Circuit'],
  ['old_donut_sfc', 'SNES Donut Plains 1'],
  ['old_frappe_64', 'N64 Frappe Snowland'],
  ['old_koopa_agb', 'GBA Bowser Castle 2'],
  ['old_baby_gc', 'GCN Baby Park'],
  ['old_noko_sfc', 'SNES Koopa Beach 2'],
  ['old_choco_64', 'N64 Choco Mountain'],
  ['old_luigi_agb', 'GBA Luigi Circuit'],
  ['old_kinoko_gc', 'GCN Mushroom Bridge'],
  ['old_choco_sfc', 'SNES Choco Island 2'],
  ['old_hyudoro_64', 'N64 Banshee Boardwalk'],
  ['old_sky_agb', 'GBA Sky Garden'],
  ['old_yoshi_gc', 'GCN Yoshi Circuit'],
  ['mini_stage1', 'Nintendo DS'],
  ['mini_stage2', 'Twilight House'],
  ['mini_stage3', 'Palm Shore'],
  ['mini_stage4', 'Tart Top'],
  ['mini_block_64', 'N64 Block Fort'],
  ['mini_dokan_gc', 'GCN Pipe Plaza'],
  ['Award', 'Award ceremony'],
  ['StaffRoll', 'Staff roll'],
  ['StaffRollTrue', 'Staff roll'],
  ['MR_stage1', 'Mission arena 1'],
  ['MR_stage2', 'Mission arena 2'],
  ['MR_stage3', 'Mission arena 3'],
  ['MR_stage4', 'Mission arena 4'],
])

export const courses: Cup[] = [
  { cup: 'Mushroom', courses: ['Figure-8 Circuit', 'Yoshi Falls', 'Cheep Cheep Beach', "Luigi's Mansion"] },
  { cup: 'Flower', courses: ['Desert Hills', 'Delfino Square', 'Waluigi Pinball', 'Shroom Ridge'] },
  { cup: 'Star', courses: ['DK Pass', 'Tick-Tock Clock', 'Mario Circuit', 'Airship Fortress'] },
  { cup: 'Special', courses: ['Wario Stadium', 'Peach Gardens', 'Bowser Castle', 'Rainbow Road'] },
  { cup: 'Shell', courses: ['SNES Mario Circuit 1', 'N64 Moo Moo Farm', 'GBA Peach Circuit', 'GCN Luigi Circuit'] },
  { cup: 'Banana', courses: ['SNES Donut Plains 1', 'N64 Frappe Snowland', 'GBA Bowser Castle 2', 'GCN Baby Park'] },
  { cup: 'Leaf', courses: ['SNES Koopa Beach 2', 'N64 Choco Mountain', 'GBA Luigi Circuit', 'GCN Mushroom Bridge'] },
  { cup: 'Lightning', courses: ['SNES Choco Island 2', 'N64 Banshee Boardwalk', 'GBA Sky Garden', 'GCN Yoshi Circuit'] },
  { cup: 'Battle', courses: ['Nintendo DS', 'Twilight House', 'Palm Shore', 'Tart Top', 'N64 Block Fort', 'GCN Pipe Plaza'] },
  {
    cup: 'Other',
    courses: [
      'Award ceremony',
      'Staff roll',
      'Mission arena 1',
      'Mission arena 2',
      'Mission arena 3',
      'Mission arena 4',
      unusedGroup,
    ],
  },
]

export function isMkds(code: string): boolean {
  return code.startsWith('AMC')
}

export function groupOf(path: string): string {
  if (!path.startsWith('data/Course/')) return sharedGroup
  const archive = path.slice('data/Course/'.length).split('#', 1)[0]
  const match = /^(.+?)(?:D?Tex|D)?\.carc$/.exec(archive)
  if (!match) return unusedGroup
  return courseNames.get(match[1]) ?? unusedGroup
}

const robTextures = ['E_RB_main', 'kart_RB_b', 'kart_RB_c', 'P_main']

/**
 * R.O.B. is grey outside Japan. His textures carry the Japanese red and cream, and the program holds four other
 * palettes in a row, in the order above. Each keeps the first greys of the palette it replaces, which finds the table.
 */
function robPalettes(program: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(program.buffer, program.byteOffset, program.byteLength)
  const starts = (at: number, ...colors: number[]) => colors.every((c, i) => view.getUint16(at + 2 * i, true) === c)
  for (let at = 0; at + 128 <= program.length; at += 4) {
    if (!starts(at, 0, 0x18c6, 0x318c) || !starts(at + 32, 0, 0x18c6)) continue
    if (!starts(at + 64, 0, 0x18c6, 0x318c) || !starts(at + 96, 0, 0x18c6, 0x318c)) continue
    return new Map(robTextures.map((name, i) => [name, program.subarray(at + 32 * i, at + 32 * i + 32)]))
  }
  return new Map()
}

/**
 * Palettes the game changes while it runs, confirmed with captures from races:
 * - All standard karts share one texture, coloured per character with a row of kart_a.NCLR.
 * - Emblems get a solid background in place of their transparent colour: white, or red and blue in team races.
 * - R.O.B. and his karts use palettes from the program.
 * Shy Guy's colours (HH_color.NCLR) only appear in download play and are not confirmed, so they are left out.
 */
export function gameVariants({ files, program }: Pick<RomContents, 'files' | 'program'>): Variants {
  const rows = new Map<string, Uint8Array>()
  for (const { path, bytes } of files) {
    if (!path.endsWith('kart/palette/kart_a.NCLR')) continue
    for (let at = 0x28; at + 32 <= Math.min(bytes.length, 0x28 + 16 * 32); at += 32) {
      const row = bytes.subarray(at, at + 32)
      if (row.some(x => x)) rows.set(row.join(), row)
    }
  }
  const kart: Variant[] = Array.from(rows.values(), palette => ({ palette }))
  const rob = robPalettes(program)
  const backgrounds = new Map([['emblem', 0x7fff], ['teamR', 0x043f], ['teamB', 0x7cc1]])

  return (path, name, palette) => {
    if (path.endsWith('kart/mario/kart_MR_a.nsbtx') && name === 'kart_MR_a') return kart
    if (/(kart|character)\/robo\/[^/]+\.nsbtx$/.test(path)) {
      // The menu archive stores the same textures with their colours in another order. Those stay as they are.
      const grey = rob.get(name)
      return grey && palette[2] === grey[2] && palette[3] === grey[3] ? [{ palette: grey }] : []
    }
    const color = /emblem\/[^/]+_emblem\.nsbtx$/.test(path) ? backgrounds.get(name) : undefined
    if (color === undefined || palette.length < 2) return []
    const solid = palette.slice()
    solid[0] = color & 255
    solid[1] = color >>> 8
    return [{ palette: solid, opaque: true }]
  }
}
