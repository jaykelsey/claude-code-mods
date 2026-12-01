// Clawd's scenes: a 40x18 pixel grid drawn at 3x as one SVG. Each pixel run is a <rect>; the motion
// is CSS keyframes in the SVG's own <style>, so the band never redraws to animate. A transform from
// CSS replaces a transform attribute, so a group placed by `transform="..."` never carries an
// animation itself: `at()` places, `anim()` moves, always as two nested groups. Pure code: no `$`.

import type { Scene } from '../types'

export type { Scene }

export const SCENES: readonly Scene[] = [
  'idle',
  'relax',
  'sleep',
  'done',
  'oops',
  'working',
  'backpack',
  'read',
  'terminal',
  'write',
  'web',
  'waiting',
  'delegate',
  'cheer',
  'facepalm',
  'commit',
]

export const GRID_W = 40
export const GRID_H = 18
export const SCALE = 3
export const SCENE_WIDTH = GRID_W * SCALE
export const SCENE_HEIGHT = GRID_H * SCALE

/** How long the "done" party shows before Clawd relaxes. */
export const DONE_MS = 6_500

const PAL: Readonly<Record<string, string>> = {
  o: '#d97757', // Clawd orange
  O: '#b65a3c', // orange shade
  e: '#1a1a1a', // eyes
  k: '#141414', // screen
  L: '#7d838c', // metal
  l: '#c3c7cf', // light metal
  g: '#8a8a8a', // gray
  P: '#efe8d6', // paper
  w: '#f4efe4', // white
  n: '#5fbf6a', // green
  N: '#2f7d3a', // dark green
  c: '#7fd6e8', // cyan
  y: '#f7dc6f', // yellow
  r: '#e5534b', // red
  p: '#f08fb0', // pink
  u: '#5a8fe6', // blue
  U: '#2d4f9e', // dark blue
  v: '#9b6be0', // violet
  b: '#8a5a2b', // wood
  B: '#5b3a1c', // dark wood
}

const fill = (c: string): string => PAL[c] ?? c

function rect(x: number, y: number, w: number, h: number, c: string): string {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill(c)}"/>`
}

/** An ASCII sprite: one character a pixel, '.' clear; each run of one color is one rect. */
function spr(rows: readonly string[], x = 0, y = 0): string {
  let out = ''
  rows.forEach((row, j) => {
    let i = 0
    while (i < row.length) {
      const c = row[i] ?? '.'
      if (c === '.') {
        i += 1
        continue
      }
      let k = i
      while (k < row.length && row[k] === c) k += 1
      out += rect(x + i, y + j, k - i, 1, c)
      i = k
    }
  })

  return out
}

/** Places `inner` at (x, y). */
function at(x: number, y: number, inner: string): string {
  return `<g transform="translate(${x} ${y})">${inner}</g>`
}

/** Moves `inner` by a CSS animation shorthand; `origin` is where a scale grows from. */
function anim(shorthand: string, inner: string, origin?: readonly [number, number]): string {
  const from = origin === undefined ? '' : `;transform-origin:${origin[0]}px ${origin[1]}px`

  return `<g style="animation:${shorthand}${from}">${inner}</g>`
}

// Every track the scenes name. Most run `step-end`, so each keyframe is a whole-pixel jump.
const KEYFRAMES: Readonly<Record<string, string>> = {
  bob: '0%{transform:translate(0,0)}50%{transform:translate(0,-1px)}',
  hop: '0%{transform:translate(0,0)}20%{transform:translate(0,-2px)}40%{transform:translate(0,-3px)}60%{transform:translate(0,-2px)}80%{transform:translate(0,0)}',
  blink: '0%{opacity:1}92%{opacity:0}96%{opacity:1}',
  look: '0%{transform:translate(0,0)}40%{transform:translate(-1px,0)}55%{transform:translate(1px,0)}70%{transform:translate(0,0)}',
  scan: '0%{transform:translate(-1px,0)}50%{transform:translate(1px,0)}',
  wave: '0%{transform:translate(0,0)}50%{transform:translate(0,-2px)}',
  on: '0%{opacity:1}50%{opacity:0}',
  off: '0%{opacity:0}50%{opacity:1}',
  vis3: '0%{opacity:1}33.33%{opacity:0}',
  rise: '0%{transform:translate(0,0);opacity:0}15%{opacity:1}100%{transform:translate(1px,-6px);opacity:0}',
  fall: '0%{transform:translate(0,-3px)}100%{transform:translate(1px,21px)}',
  grow: '0%{transform:scale(0,1)}75%{transform:scale(1,1)}100%{transform:scale(1,1)}',
  scroll: '0%{transform:translate(0,0)}100%{transform:translate(0,-8px)}',
  pencil: '0%{transform:translate(0,0)}25%{transform:translate(2px,0)}50%{transform:translate(4px,1px)}75%{transform:translate(6px,1px)}',
  page: '0%{transform:scale(1,1)}60%{transform:scale(1,1)}70%{transform:scale(0.5,1)}80%{transform:scale(-0.5,1)}90%{transform:scale(-1,1)}',
  send: '0%{transform:translate(0,0);opacity:0}10%{opacity:1}80%{opacity:1}100%{transform:translate(-14px,0);opacity:0}',
  tap: '0%{transform:translate(0,0)}50%{transform:translate(0,-1px)}',
  dance: '0%{transform:translate(0,0)}25%{transform:translate(-1px,-2px)}50%{transform:translate(0,0)}75%{transform:translate(1px,-2px)}',
  zzz: '0%{transform:translate(0,0);opacity:0}10%{opacity:1}50%{opacity:1}65%{transform:translate(-1px,-1px);opacity:0}100%{transform:translate(-1px,-1px);opacity:0}',
  pop: '0%{transform:scale(0)}12%{transform:scale(1.2)}24%{transform:scale(1)}',
  shake: '0%{transform:translate(0,0)}10%{transform:translate(-1px,0)}20%{transform:translate(1px,0)}30%{transform:translate(-1px,0)}40%{transform:translate(0,0)}',
  drip: '0%{transform:translate(0,0);opacity:1}100%{transform:translate(0,5px);opacity:0}',
  dizzy: '0%{transform:translate(-4px,0)}25%{transform:translate(0,-1px)}50%{transform:translate(4px,0)}75%{transform:translate(0,1px)}',
}

const STYLE =
  `<style>g{animation-fill-mode:both}` +
  Object.entries(KEYFRAMES)
    .map(([name, body]) => `@keyframes ${name}{${body}}`)
    .join('') +
  `@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style>`

// ---------- Clawd ----------

type Eyes = 'normal' | 'look' | 'scan' | 'down' | 'focus' | 'happy' | 'shades' | 'closed' | 'crossed'

type ClawdOpts = {
  eyes?: Eyes
  /** The whole body's animation. */
  move?: string
  armL?: string
  armR?: string
  armLUp?: boolean
  armRUp?: boolean
  /** Both arms hang low (a slump). */
  armsLow?: boolean
  /** The right arm lies across the face, over the right eye. */
  palm?: boolean
  sit?: boolean
  /** Legs step in turn (typing, tapping a foot). */
  legs?: 'still' | 'walk' | 'tap'
}

function eyes(kind: Eyes): string {
  const pair = rect(4, 1, 1, 2, 'e') + rect(11, 1, 1, 2, 'e')
  switch (kind) {
    case 'normal':
      return anim('blink 4s step-end infinite', pair)
    case 'look':
      return anim('look 7s step-end infinite', anim('blink 4s step-end infinite', pair))
    case 'scan':
      return anim('scan .8s step-end infinite', pair)
    case 'down':
      return rect(4, 2, 1, 2, 'e') + rect(11, 2, 1, 2, 'e')
    case 'focus':
      return rect(3, 2, 2, 1, 'e') + rect(10, 2, 2, 1, 'e') + rect(3, 1, 2, 1, 'O') + rect(10, 1, 2, 1, 'O')
    case 'happy':
      return spr(['.e.', 'e.e'], 3, 1) + spr(['.e.', 'e.e'], 10, 1)
    case 'closed':
      return rect(3, 2, 2, 1, 'e') + rect(10, 2, 2, 1, 'e')
    case 'crossed':
      return spr(['e.e', '.e.', 'e.e'], 3, 1) + spr(['e.e', '.e.', 'e.e'], 10, 1)
    case 'shades':
      return spr(['kkkkk.kkkkk', 'kkkkkkkkkkk', '.kkk...kkk.'], 2, 1) + rect(3, 1, 1, 1, 'w') + rect(9, 1, 1, 1, 'w')
  }
}

/** Clawd, 16x8: a 12x6 body, a 2x2 arm on each side, four 1x2 legs. */
function clawd(x: number, y: number, o: ClawdOpts = {}): string {
  const body = rect(2, 0, 12, 6, 'o') + rect(2, 5, 12, 1, 'O')
  const low = o.armsLow ? 2 : 0
  const left = o.armLUp ? rect(0, 0, 2, 2, 'o') + rect(1, 2, 1, 1, 'o') : rect(0, 2 + low, 2, 2, 'o')
  // The palm is drawn last, over the eye; its shade sets it off from the face.
  const right = o.palm ? '' : o.armRUp ? rect(14, 0, 2, 2, 'o') + rect(14, 2, 1, 1, 'o') : rect(14, 2 + low, 2, 2, 'o')
  const palm = o.palm ? rect(8, 1, 6, 2, 'O') + rect(14, 1, 2, 3, 'O') : ''
  const armL = o.armL === undefined ? left : anim(o.armL, left)
  const armR = o.armR === undefined ? right : anim(o.armR, right)
  let legs = ''
  if (!o.sit) {
    const outer = rect(3, 6, 1, 2, 'o') + rect(12, 6, 1, 2, 'o')
    const inner = rect(5, 6, 1, 2, 'o') + rect(10, 6, 1, 2, 'o')
    if (o.legs === 'walk') {
      legs = anim('bob .3s step-end infinite', outer) + anim('bob .3s step-end infinite -.15s', inner)
    } else if (o.legs === 'tap') {
      legs = outer + rect(5, 6, 1, 2, 'o') + anim('tap .5s step-end infinite', rect(10, 6, 1, 2, 'o'))
    } else {
      legs = outer + inner
    }
  }
  const whole = legs + body + armL + armR + eyes(o.eyes ?? 'normal') + palm

  return at(x, y, o.move === undefined ? whole : anim(o.move, whole))
}

const SPARK = ['.y.', 'yyy', '.y.']
const sparkle = (x: number, y: number, delay: number): string =>
  at(x, y, anim(`on 1.6s step-end infinite ${-delay}s`, spr(SPARK)))

// ---------- the scenes; Clawd stands at (22, 10), props to his left ----------

function idle(): string {
  const plant = spr(['.n.n.', 'nNnNn', '.nNn.', '..N..', 'bbbbb', '.bbb.', '.bbb.'], 9, 10)

  return plant + sparkle(4, 3, 0) + sparkle(15, 6, 0.8) + clawd(22, 10, { eyes: 'look', move: 'bob 2.4s step-end infinite' })
}

function relax(): string {
  const chair = spr(['B..........B', 'bbbbbbbbbbbb', 'b..........b'], 21, 15)
  const mug = spr(['PPPP.', 'PrrPP', 'PPPP.', 'PPPP.'], 14, 13)
  const steam = [0, 1.2].map((d, i) => at(15 + i * 2, 11, anim(`rise 2.4s steps(6) infinite ${-d}s`, spr(['g', 'g'])))).join('')

  return chair + mug + steam + clawd(22, 9, { eyes: 'shades', sit: true, move: 'bob 3s step-end infinite' })
}

function done(): string {
  const colors = ['r', 'y', 'c', 'n', 'p', 'v', 'u']
  let confetti = ''
  for (let i = 0; i < 14; i++) {
    const x = 1 + ((i * 11) % 38)
    const dur = (1.4 + ((i * 7) % 5) * 0.2).toFixed(1)
    const delay = (((i * 13) % 10) / 10).toFixed(1)
    const c = colors[i % colors.length] ?? 'y'
    confetti += at(x, 0, anim(`fall ${dur}s steps(12) infinite -${delay}s`, i % 2 ? rect(0, 0, 1, 2, c) : rect(0, 0, 2, 1, c)))
  }
  const mood = clawd(22, 10, {
    eyes: 'happy',
    armLUp: true,
    armRUp: true,
    armL: 'wave .3s step-end infinite',
    armR: 'wave .3s step-end infinite -.15s',
    legs: 'walk',
    move: 'dance 1.2s step-end infinite',
  })

  return confetti + sparkle(6, 8, 0) + sparkle(16, 4, 0.5) + mood
}

/** Clawd at the keys; `slow` halves the pace (a heavy load). */
function typingClawd(eyesKind: Eyes, x = 22, slow = false): string {
  const [body, arm, lag] = slow ? ['1.2s', '.6s', '.3s'] : ['.6s', '.3s', '.15s']

  return clawd(x, 10, {
    eyes: eyesKind,
    move: `bob ${body} step-end infinite`,
    armL: `bob ${arm} step-end infinite`,
    armR: `bob ${arm} step-end infinite -${lag}`,
  })
}

/** The laptop of the working scenes, with what its 12x4 screen (at 6, 9) shows. */
function laptop(screen: string): string {
  return rect(5, 8, 14, 6, 'L') + rect(6, 9, 12, 4, 'k') + screen + rect(3, 14, 18, 1, 'l') + rect(4, 15, 16, 1, 'L')
}

const CODE = [5, 8, 4, 7]
  .map((w, i) => anim(`grow 1.6s steps(${w}) infinite ${-i * 0.4}s`, rect(7, 9 + i, w, 1, i % 2 ? 'c' : 'n'), [7, 9 + i]))
  .join('')

function working(): string {
  return laptop(CODE) + typingClawd('focus')
}

// The working scene under a load: the laptop three pixels left, and a pack that towers over Clawd.
function backpack(): string {
  const pack = spr(
    ['..BBBBB..', '.BbbbbbB.', 'BbbbbbbbB', 'BbbbbbbbB', 'BBBBBBBBB', 'BbbbyybbB', 'BbbbyybbB', 'BbbbbbbbB', 'BbbbbbbbB', 'BbbbbbbbB', '.BBBBBBB.'],
    31,
    5,
  )
  const roll = spr(['.nBnnnBn.', 'NnBnnnBnn', '.nBnnnBn.'], 31, 2)
  const strap = rect(31, 10, 1, 6, 'B')
  const load = (inner: string): string => anim('bob 1.2s step-end infinite', inner)
  const sweat = [
    [19, 6, 0],
    [26, 4, 0.7],
  ]
    .map(([x, y, d]) => at(x ?? 0, y ?? 0, anim(`drip 1.4s steps(5) infinite ${-(d ?? 0)}s`, spr(['c', 'c']))))
    .join('')

  return at(-3, 0, laptop(CODE)) + load(roll + pack) + typingClawd('focus', 19, true) + load(strap) + sweat
}

function read(): string {
  const book = spr(['UPPPPUPPPPU', 'UPgggUPgggU', 'UPPPPUPPPPU', 'UPgggUPggPU', 'UUUUUUUUUUU'], 9, 12)
  // The right page turns over the spine (x 14): it scales about its own left edge.
  const page = anim('page 3s step-end infinite', spr(['PPPP', 'PggP', 'PPPP', 'PgPP']), [0, 0])

  return book + at(15, 12, page) + clawd(22, 10, { eyes: 'down', move: 'bob 3s step-end infinite' })
}

function terminal(): string {
  const monitor = rect(2, 4, 17, 10, 'L') + rect(3, 5, 15, 8, 'k') + rect(9, 14, 3, 1, 'L') + rect(7, 15, 7, 1, 'L')
  const widths = [6, 9, 4, 11, 7, 5, 10, 3]
  const rows = widths.map((w, i) => rect(4, 6 + i * 2, w, 1, i % 3 ? 'n' : 'g')).join('')
  const scrolled = `<g clip-path="url(#screen)">${anim('scroll 2.4s steps(4) infinite', rows + rows.replace(/y="(\d+)"/g, (_m, v: string) => `y="${Number(v) + 16}"`))}</g>`
  const clip = `<clipPath id="screen"><rect x="3" y="5" width="15" height="8"/></clipPath>`
  const cursor = anim('on .8s step-end infinite', rect(16, 11, 1, 1, 'n'))

  return clip + monitor + scrolled + cursor + typingClawd('focus')
}

function write(): string {
  const paper = rect(5, 9, 12, 8, 'P')
  const lines = [8, 6, 9]
    .map((w, i) => anim(`grow 3s steps(${w}) infinite ${-i}s`, rect(7, 11 + i * 2, w, 1, 'g'), [7, 11 + i * 2]))
    .join('')
  const pencil = at(7, 6, anim('pencil 1.2s step-end infinite', spr(['..y', '.yy', 'yy.', 'b..'])))

  return paper + lines + pencil + clawd(22, 10, { eyes: 'down', armL: 'bob .3s step-end infinite' })
}

function web(): string {
  const frames = [
    ['..uuuuu..', '.unnuuuu.', 'unnnuuuuu', 'uunuuunnu', 'uuuuunnnu', 'uuuuuunuu', 'uunuuuuuu', '.unnuuuu.', '..uuuuu..'],
    ['..uuuuu..', '.uunnuuu.', 'uuunnnuuu', 'uuuunuuun', 'nuuuuunnn', 'uuuuuuunu', 'uuunuuuuu', '.uuunnuu.', '..uuuuu..'],
    ['..uuuuu..', '.uuuunnu.', 'uuuuunnnu', 'nuuuuunuu', 'nnuuuuuun', 'nuuuuuuuu', 'uuuuunuuu', '.uuuuunn.', '..uuuuu..'],
  ]
  const globe = frames.map((rows, i) => anim(`vis3 1.8s step-end infinite ${-i * 0.6}s`, spr(rows))).join('')
  const stand = rect(10, 15, 3, 1, 'L') + rect(8, 16, 7, 1, 'L')

  return at(7, 5, globe) + stand + clawd(22, 10, { eyes: 'scan' })
}

function waiting(): string {
  const bubble = spr(['.wwwww.', 'wwwrwww', 'wwwrwww', 'wwwrwww', 'wwwwwww', 'wwwrwww', '.wwwww.', '....ww.', '.....w.'], 12, 0)

  return (
    anim('bob .5s step-end infinite', bubble) +
    clawd(22, 10, { armRUp: true, armR: 'wave .4s step-end infinite', legs: 'tap', eyes: 'normal' })
  )
}

function delegate(): string {
  const arrow = spr(['.y..', 'yyyy', '.y..'])
  const arrows = [0, 0.8, 1.6].map(d => at(17, 11, anim(`send 2.4s steps(14) infinite ${-d}s`, arrow))).join('')
  const clipboard = spr(['.ll.', 'bbbb', 'bPPb', 'bPgb', 'bPPb', 'bbbb'], 36, 10)

  return arrows + clawd(20, 10, { armLUp: true, armL: 'wave .6s step-end infinite', eyes: 'normal' }) + clipboard
}

// Asleep: a nightcap, a blanket, a low moon, and z's that drift up one after another.
function sleep(): string {
  const moon = spr(['..yyy.', '.yyy..', 'yyy...', 'yyy...', '.yyy..', '..yyy.'], 1, 8)
  const stars = [
    [2, 3, 0],
    [15, 13, 0.9],
    [18, 1, 0.4],
  ]
    .map(([x, y, d]) => anim(`on 2.4s step-end infinite ${-(d ?? 0)}s`, rect(x ?? 0, y ?? 0, 1, 1, 'y')))
    .join('')
  const zs = [
    { rows: ['uuuu', '..u.', '.u..', 'uuuu'], x: 19, y: 8, delay: 0 },
    { rows: ['uuuuu', '...u.', '..u..', '.u...', 'uuuuu'], x: 13, y: 4, delay: 2.4 },
    { rows: ['uuuuuu', '....u.', '...u..', '..u...', '.u....', 'uuuuuu'], x: 6, y: 0, delay: 1.2 },
  ]
    .map(z => at(z.x, z.y, anim(`zzz 3.6s steps(4) infinite ${-z.delay}s`, spr(z.rows))))
    .join('')
  const cap = spr(['....uu......', '...uuuu.....', '..uuuuuuuu..', '.ccccccccuyy'], 24, 8)
  const blanket = rect(22, 16, 16, 2, 'U') + rect(22, 16, 16, 1, 'u')
  const breath = 'bob 4s step-end infinite'

  return moon + stars + zs + clawd(22, 12, { eyes: 'closed', sit: true, move: breath }) + anim(breath, cap) + blanket
}

/** A round badge, 11 across, with a mark in white: the sign of a test run's result. */
function badge(color: string, shade: string, mark: readonly string[]): string {
  const disc = ['...ddddd...', '..ddddddd..', '.ddddddddd.', 'ddddddddddd', 'ddddddddddd', 'ddddddddddd', 'ddddddddddd', 'ddddddddddd', '.ddddddddd.', '..sssssss..', '...sssss...']
  const body = spr(disc.map(row => row.replaceAll('d', color).replaceAll('s', shade)))

  return at(5, 5, anim('pop 2.5s step-end infinite', body + spr(mark, 2, 2), [5.5, 5.5]))
}

// The tests passed: a green tick, and Clawd jumps for it.
function cheer(): string {
  const tick = ['......w', '.....ww', 'w...ww.', 'ww.ww..', '.www...', '..w....']
  const mood = clawd(22, 10, {
    eyes: 'happy',
    armLUp: true,
    armRUp: true,
    armL: 'wave .3s step-end infinite',
    armR: 'wave .3s step-end infinite -.15s',
    move: 'hop .6s step-end infinite',
  })

  return badge('n', 'N', tick) + sparkle(1, 2, 0) + sparkle(17, 3, 0.8) + mood
}

// The tests failed: a red cross, and Clawd's hand on his face.
function facepalm(): string {
  const cross = ['ww...ww', '.ww.ww.', '..www..', '..www..', '.ww.ww.', 'ww...ww']
  const sigh = at(20, 9, anim('drip 2s steps(5) infinite', spr(['c', 'c'])))

  return badge('r', 'O', cross) + sigh + clawd(22, 10, { eyes: 'closed', palm: true, move: 'shake 2.4s step-end infinite' })
}

// The turn broke: the laptop shows red and smokes, and Clawd sits dazed.
function oops(): string {
  const alarm = anim('on 1s step-end infinite', rect(6, 9, 12, 4, 'r') + rect(11, 9, 2, 2, 'w') + rect(11, 12, 2, 1, 'w'))
  const smoke = [0, 0.8, 1.6].map((d, i) => at(8 + i * 3, 6, anim(`rise 2.4s steps(6) infinite ${-d}s`, spr(['g', 'g'])))).join('')
  const stars = [0, 1.2].map(d => at(29, 9, anim(`dizzy 2.4s step-end infinite ${-d}s`, rect(0, 0, 1, 1, 'y')))).join('')

  return laptop(alarm) + smoke + stars + clawd(22, 12, { eyes: 'crossed', armsLow: true, sit: true })
}

// A commit landed: a new dot on the branch, and Clawd plants a flag on it.
function commit(): string {
  const branch = rect(1, 16, 20, 1, 'L')
  const dot = (x: number, c: string): string => rect(x, 15, 3, 3, c)
  const fresh = anim('pop 2.5s step-end infinite', dot(19, 'n'), [20.5, 16.5])
  const pole = rect(20, 3, 1, 12, 'L') + rect(20, 2, 1, 1, 'y')
  const flag = [
    ['rrrrrrr', 'rrrrrrr', '.rrrrrr', 'rrrrrrr'],
    ['.rrrrrr', 'rrrrrrr', 'rrrrrrr', '.rrrrrr'],
  ]
    .map((rows, i) => anim(`${i ? 'off' : 'on'} .8s step-end infinite`, spr(rows, 13, 3)))
    .join('')

  return branch + dot(3, 'u') + dot(11, 'u') + fresh + pole + flag + clawd(22, 10, { eyes: 'happy', armLUp: true, move: 'bob .6s step-end infinite' })
}

const DRAW: Readonly<Record<Scene, () => string>> = {
  idle,
  relax,
  sleep,
  done,
  oops,
  working,
  backpack,
  read,
  terminal,
  write,
  web,
  waiting,
  delegate,
  cheer,
  facepalm,
  commit,
}

/** What each scene says to a reader who cannot see it. */
export const ALT: Readonly<Record<Scene, string>> = {
  idle: 'Clawd is idle',
  relax: 'Clawd is relaxing with a drink',
  sleep: 'Clawd is asleep',
  done: 'Clawd is celebrating a finished turn',
  oops: 'Clawd is dazed: the turn ended in an error',
  working: 'Clawd is working on a laptop',
  backpack: 'Clawd is working under a heavy backpack: the context is nearly full',
  read: 'Clawd is reading',
  terminal: 'Clawd is running commands at a terminal',
  write: 'Clawd is writing',
  web: 'Clawd is browsing the web',
  waiting: 'Clawd is waving: Claude needs you',
  delegate: 'Clawd is handing work to subagents',
  cheer: 'Clawd is cheering: the tests passed',
  facepalm: 'Clawd has a hand on his face: the tests failed',
  commit: 'Clawd is planting a flag: a commit landed',
}

const cache = new Map<Scene, string>()

/** The SVG of `scene`: the same string each time, so a redraw that keeps the scene keeps its image. */
export function sceneSvg(scene: Scene): string {
  const hit = cache.get(scene)
  if (hit !== undefined) return hit
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${GRID_W} ${GRID_H}" width="${SCENE_WIDTH}" height="${SCENE_HEIGHT}" shape-rendering="crispEdges">` +
    `${STYLE}${DRAW[scene]()}</svg>`
  cache.set(scene, svg)

  return svg
}
