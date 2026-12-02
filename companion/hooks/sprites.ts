// The companion's art, authored here by hand: one small person at a desk with a monitor, the
// arms and faces of each pose, what the monitor shows for each activity, and the badges. Every
// glyph is drawn for this mod; none is a product's logo. Pure data: no code runs here.

import type { Activity, Database, Language } from '../types'

/** One character of a grid names a color here; `.` draws nothing. */
export const PALETTE: Readonly<Record<string, string>> = {
  h: '#2f2a4f', // hair
  H: '#4d4780', // hair, lit
  s: '#eab890', // skin
  S: '#c98e69', // skin, shaded
  b: '#e79a8a', // blush
  e: '#1f1b33', // eyes, mouth
  w: '#ffffff', // a glint
  c: '#d97757', // hoodie
  C: '#b25a3f', // hoodie, shaded
  P: '#3a3f55', // headphone band
  p: '#49c5b6', // headphone cups
  t: '#7dd3fc', // a drop of sweat
  y: '#ffd866', // a sparkle
}

/** The room. */
export const ROOM = {
  wall: '#262a40',
  wallLow: '#2d3250',
  desk: '#8a6a4f',
  deskEdge: '#a6805f',
  deskFront: '#6b5038',
  frame: '#11131c',
  frameLit: '#3a3f55',
  screen: '#161b2b',
  keys: '#aab2c0',
  keyboard: '#3a3f4b',
  dots: '#e8eaf6',
} as const

/** The person's box on the canvas: 20 wide, 22 tall, its left edge one pixel in. */
export const PERSON = { x: 1, y: 0, width: 20, height: 22 } as const

/** Head, headphones and hoodie, with no arms and no face. */
export const BODY: readonly string[] = [
  '....................',
  '....................',
  '.......PPPPPP.......',
  '.....PhhhhhhhhP.....',
  '....PhhHHhhhhhhP....',
  '...PhhHhhhhhhhhhP...',
  '...PhhhhsssshhhhP...',
  '...PhhsssssssshhP...',
  '..pphsssssssssshpp..',
  '..pphsssssssssshpp..',
  '..ppsbssssssssbspp..',
  '.....ssssssssss.....',
  '......ssssssss......',
  '........SSSS........',
  '.....cccCSSCccc.....',
  '....cccccCCccccc....',
  '...cccccccccccccc...',
  '...cccccccccccccc...',
  '...cccccccccccccc...',
  '...cccccccccccccc...',
  '...cccccccccccccc...',
  '...cccccccccccccc...',
]

/** A few pixels of one color, in the person's box: `[x, y, width, height, color]`. */
export type Stroke = readonly [x: number, y: number, width: number, height: number, color: string]

export type Eyes = 'front' | 'right' | 'up' | 'closed' | 'happy' | 'wide' | 'glasses' | 'wince'
export type Mouth = 'smile' | 'flat' | 'open' | 'frown'
export type Arms = 'rest' | 'typeA' | 'typeB' | 'chin' | 'waveA' | 'waveB' | 'cheerA' | 'cheerB' | 'point'

export const EYES: Readonly<Record<Eyes, readonly Stroke[]>> = {
  front: [
    [7, 8, 1, 2, 'e'],
    [12, 8, 1, 2, 'e'],
  ],
  // Toward the monitor.
  right: [
    [8, 8, 1, 2, 'e'],
    [13, 8, 1, 2, 'e'],
  ],
  // Up and away, where the thought goes.
  up: [
    [8, 7, 1, 2, 'e'],
    [13, 7, 1, 2, 'e'],
  ],
  closed: [
    [6, 9, 2, 1, 'e'],
    [12, 9, 2, 1, 'e'],
  ],
  happy: [
    [6, 9, 1, 1, 'e'],
    [7, 8, 1, 1, 'e'],
    [8, 9, 1, 1, 'e'],
    [11, 9, 1, 1, 'e'],
    [12, 8, 1, 1, 'e'],
    [13, 9, 1, 1, 'e'],
  ],
  wide: [
    [7, 8, 2, 2, 'e'],
    [12, 8, 2, 2, 'e'],
    [7, 8, 1, 1, 'w'],
    [12, 8, 1, 1, 'w'],
  ],
  // Reading glasses: two frames with a glint in each, and a bridge.
  glasses: [
    [6, 7, 3, 3, 'e'],
    [11, 7, 3, 3, 'e'],
    [9, 8, 2, 1, 'e'],
    [7, 8, 1, 1, 'w'],
    [12, 8, 1, 1, 'w'],
  ],
  // Screwed shut: > and <.
  wince: [
    [6, 7, 1, 1, 'e'],
    [7, 8, 1, 1, 'e'],
    [6, 9, 1, 1, 'e'],
    [13, 7, 1, 1, 'e'],
    [12, 8, 1, 1, 'e'],
    [13, 9, 1, 1, 'e'],
  ],
}

export const MOUTH: Readonly<Record<Mouth, readonly Stroke[]>> = {
  smile: [
    [8, 11, 1, 1, 'e'],
    [9, 12, 2, 1, 'e'],
    [11, 11, 1, 1, 'e'],
  ],
  flat: [[9, 12, 2, 1, 'e']],
  open: [[9, 11, 2, 2, 'e']],
  frown: [
    [9, 11, 2, 1, 'e'],
    [8, 12, 1, 1, 'e'],
    [11, 12, 1, 1, 'e'],
  ],
}

const REST_LEFT: readonly Stroke[] = [
  [4, 16, 1, 3, 'C'],
  [4, 19, 2, 1, 'C'],
  [4, 20, 2, 2, 's'],
]
const REST_RIGHT: readonly Stroke[] = [
  [15, 16, 1, 3, 'C'],
  [14, 19, 2, 1, 'C'],
  [14, 20, 2, 2, 's'],
]
// An arm up past the headphones, and its mirror.
const RAISED_RIGHT: readonly Stroke[] = [
  [15, 14, 2, 2, 'C'],
  [17, 11, 2, 4, 'c'],
  [18, 7, 2, 5, 'c'],
  [17, 13, 1, 2, 'C'],
]
const RAISED_LEFT: readonly Stroke[] = [
  [3, 14, 2, 2, 'C'],
  [1, 11, 2, 4, 'c'],
  [0, 7, 2, 5, 'c'],
  [2, 13, 1, 2, 'C'],
]

export const ARMS: Readonly<Record<Arms, readonly Stroke[]>> = {
  rest: [...REST_LEFT, ...REST_RIGHT],
  // Hands on the keys, one up and one down; the other frame swaps them.
  typeA: [
    [4, 16, 1, 2, 'C'],
    [5, 18, 2, 1, 'C'],
    [6, 19, 2, 2, 's'],
    [15, 16, 1, 3, 'C'],
    [13, 19, 2, 1, 'C'],
    [12, 20, 2, 2, 's'],
  ],
  typeB: [
    [4, 16, 1, 3, 'C'],
    [5, 19, 2, 1, 'C'],
    [6, 20, 2, 2, 's'],
    [15, 16, 1, 2, 'C'],
    [13, 18, 2, 1, 'C'],
    [12, 19, 2, 2, 's'],
  ],
  // A hand at the chin.
  chin: [
    ...REST_LEFT,
    [15, 17, 1, 3, 'C'],
    [14, 15, 1, 2, 'C'],
    [13, 14, 1, 1, 'C'],
    [12, 13, 3, 1, 'S'],
    [13, 12, 2, 1, 's'],
  ],
  waveA: [...REST_LEFT, ...RAISED_RIGHT, [18, 4, 2, 3, 's']],
  waveB: [...REST_LEFT, ...RAISED_RIGHT, [17, 4, 2, 3, 's'], [17, 7, 1, 1, 'c']],
  cheerA: [...RAISED_LEFT, ...RAISED_RIGHT, [0, 4, 2, 3, 's'], [18, 4, 2, 3, 's']],
  cheerB: [...RAISED_LEFT, ...RAISED_RIGHT, [0, 6, 2, 1, 'c'], [18, 6, 2, 1, 'c'], [0, 3, 2, 3, 's'], [18, 3, 2, 3, 's']],
  // An arm out toward the monitor.
  point: [...REST_LEFT, [16, 16, 3, 2, 'C'], [19, 16, 1, 2, 's']],
}

/** A pose: one frame, or two that take turns. */
export type Pose = { eyes: readonly [Eyes, Eyes]; mouth: readonly [Mouth, Mouth]; arms: readonly [Arms, Arms] }

const TYPING: Pose = { eyes: ['right', 'right'], mouth: ['flat', 'flat'], arms: ['typeA', 'typeB'] }

export const POSES: Readonly<Record<Activity, Pose>> = {
  idle: { eyes: ['front', 'closed'], mouth: ['smile', 'smile'], arms: ['rest', 'rest'] },
  working: { eyes: ['right', 'right'], mouth: ['smile', 'smile'], arms: ['rest', 'rest'] },
  thinking: { eyes: ['up', 'up'], mouth: ['flat', 'flat'], arms: ['chin', 'chin'] },
  analyzing: { eyes: ['glasses', 'glasses'], mouth: ['flat', 'flat'], arms: ['chin', 'chin'] },
  writing: TYPING,
  querying: TYPING,
  reading: { eyes: ['right', 'wide'], mouth: ['flat', 'flat'], arms: ['rest', 'rest'] },
  searching: { eyes: ['wide', 'right'], mouth: ['flat', 'flat'], arms: ['rest', 'rest'] },
  browsing: { eyes: ['right', 'wide'], mouth: ['smile', 'smile'], arms: ['rest', 'rest'] },
  running: { eyes: ['right', 'right'], mouth: ['flat', 'open'], arms: ['rest', 'rest'] },
  answering: { eyes: ['front', 'front'], mouth: ['open', 'smile'], arms: ['typeA', 'typeB'] },
  delegating: { eyes: ['right', 'right'], mouth: ['smile', 'open'], arms: ['point', 'point'] },
  waiting: { eyes: ['front', 'front'], mouth: ['smile', 'smile'], arms: ['waveA', 'waveB'] },
  done: { eyes: ['happy', 'happy'], mouth: ['smile', 'open'], arms: ['cheerA', 'cheerB'] },
  oops: { eyes: ['wince', 'wince'], mouth: ['frown', 'frown'], arms: ['rest', 'rest'] },
}

// ---------- the monitor ----------

/** The monitor's box on the canvas, and the picture area inside its frame. */
export const MONITOR = { x: 22, y: 8, width: 15, height: 11 } as const
export const GLYPH = { width: 11, height: 7 } as const

/** Letters three pixels wide and five tall, for the badges. */
export const FONT: Readonly<Record<string, readonly string[]>> = {
  P: ['###', '#.#', '###', '#..', '#..'],
  y: ['...', '#.#', '#.#', '.##', '##.'],
  J: ['..#', '..#', '..#', '#.#', '###'],
  S: ['###', '#..', '###', '..#', '###'],
  T: ['###', '.#.', '.#.', '.#.', '.#.'],
  Q: ['###', '#.#', '#.#', '###', '..#'],
  L: ['#..', '#..', '#..', '#..', '###'],
  '>': ['#..', '.#.', '..#', '.#.', '#..'],
  '<': ['..#', '.#.', '#..', '.#.', '..#'],
  '/': ['..#', '..#', '.#.', '#..', '#..'],
  _: ['...', '...', '...', '...', '###'],
}

/** A language's badge: its letters on the monitor, in its colors. */
export const LANGUAGE_TILE: Readonly<Record<Language, { text: string; ink: string; paper: string }>> = {
  python: { text: 'Py', ink: '#ffd866', paper: '#24476b' },
  javascript: { text: 'JS', ink: '#2a2a2a', paper: '#e8c93a' },
  typescript: { text: 'TS', ink: '#ffffff', paper: '#2f6fb7' },
  sql: { text: 'SQL', ink: '#8be9c9', paper: '#23344f' },
  shell: { text: '>_', ink: '#7ee787', paper: '#161b2b' },
  code: { text: '</>', ink: '#c4b5fd', paper: '#161b2b' },
}

/** What the monitor shows when no language is in play: two frames each, `#` in the given ink. */
export type ScreenArt = { ink: string; frames: readonly [readonly string[], readonly string[]] }

const PAGE = ['..#######..', '..#.....#..', '..#.###.#..', '..#.....#..', '..#.###.#..', '..#.....#..', '..#######..']
const PAGE_READ = ['..#######..', '..#.....#..', '..#.###.#..', '..#.....#..', '..#.#...#..', '..#.....#..', '..#######..']
const LENS = ['...###.....', '..#...#....', '..#...#....', '..#...#....', '...###.....', '......##...', '.......##..']
const LENS_MOVED = ['....###....', '...#...#...', '...#...#...', '...#...#...', '....###....', '.......##..', '........##.']
const GLOBE = ['...#####...', '..#.#.#.#..', '..#######..', '..#.#.#.#..', '..#######..', '..#.#.#.#..', '...#####...']
const GLOBE_TURNED = ['...#####...', '..##.#.##..', '..#######..', '..##.#.##..', '..#######..', '..##.#.##..', '...#####...']
const PROMPT = ['...........', '.#.........', '..#........', '...#.......', '..#........', '.#...####..', '...........']
const PROMPT_BLINK = ['...........', '.#.........', '..#........', '...#.......', '..#........', '.#.........', '...........']
const CHART = ['...........', '.......##..', '....##.##..', '....##.##..', '.##.##.##..', '.##.##.##..', '###########']
const CHART_MOVED = ['...........', '....##.....', '....##.##..', '.##.##.##..', '.##.##.##..', '.##.##.##..', '###########']
const DOTS = ['...........', '...........', '...........', '..#..#..#..', '...........', '...........', '...........']
const DOTS_FEWER = ['...........', '...........', '...........', '..#..#.....', '...........', '...........', '...........']
const CHAT = ['.#########.', '.#.......#.', '.#.#####.#.', '.#.###...#.', '.#########.', '...##......', '..#........']
const CHAT_MORE = ['.#########.', '.#.......#.', '.#.#####.#.', '.#.#####.#.', '.#########.', '...##......', '..#........']
const QUESTION = ['....###....', '...#...#...', '......#....', '.....#.....', '.....#.....', '...........', '.....#.....']
const CHECK = ['...........', '.........#.', '........#..', '.#.....#...', '..#...#....', '...#.#.....', '....#......']
const BANG = ['.....#.....', '.....#.....', '.....#.....', '.....#.....', '.....#.....', '...........', '.....#.....']
const CURSOR = ['...........', '...........', '...........', '...........', '...........', '.###.......', '...........']
const BLANK = ['...........', '...........', '...........', '...........', '...........', '...........', '...........']
// One box handing work down to three.
const HELPERS = ['....###....', '....###....', '.....#.....', '.#########.', '.#...#...#.', '###.###.###', '###.###.###']
const HELPERS_BUSY = ['....###....', '....###....', '.....#.....', '.#########.', '.#...#...#.', '###.#.#.###', '###.###.###']

export const SCREEN: Readonly<Record<Activity, ScreenArt>> = {
  idle: { ink: '#7c86a8', frames: [CURSOR, CURSOR] },
  working: { ink: '#e8eaf6', frames: [CURSOR, BLANK] },
  thinking: { ink: '#7c86a8', frames: [DOTS, DOTS_FEWER] },
  analyzing: { ink: '#8be9c9', frames: [CHART, CHART_MOVED] },
  writing: { ink: '#e8eaf6', frames: [PAGE, PAGE_READ] },
  querying: { ink: '#8be9c9', frames: [PROMPT, PROMPT_BLINK] },
  reading: { ink: '#e8eaf6', frames: [PAGE, PAGE_READ] },
  searching: { ink: '#e8eaf6', frames: [LENS, LENS_MOVED] },
  browsing: { ink: '#7dd3fc', frames: [GLOBE, GLOBE_TURNED] },
  running: { ink: '#7ee787', frames: [PROMPT, PROMPT_BLINK] },
  answering: { ink: '#e8eaf6', frames: [CHAT, CHAT_MORE] },
  delegating: { ink: '#ffd866', frames: [HELPERS, HELPERS_BUSY] },
  waiting: { ink: '#ffb454', frames: [QUESTION, QUESTION] },
  done: { ink: '#7ee787', frames: [CHECK, CHECK] },
  oops: { ink: '#ff6b6b', frames: [BANG, BANG] },
}

// ---------- the database badge ----------

/** Where the database's badge floats: above the monitor. */
export const DATABASE_AT = { x: 26, y: 0 } as const

/** A database's badge: a glyph seven pixels square. A snow crystal, a lens over columns, a drum. */
export const DATABASE_GLYPH: Readonly<Record<Database, { ink: string; rows: readonly string[] }>> = {
  snowflake: {
    ink: '#7dd3fc',
    rows: ['...#...', '.#.#.#.', '..###..', '#######', '..###..', '.#.#.#.', '...#...'],
  },
  bigquery: {
    ink: '#6ea8ff',
    rows: ['.###...', '#...#..', '#.#.#..', '#.#.#..', '.###...', '....##.', '.....##'],
  },
  database: {
    ink: '#cbd5e1',
    rows: ['.#####.', '#.....#', '#######', '#.....#', '#######', '#.....#', '.#####.'],
  },
}
