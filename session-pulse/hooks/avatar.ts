// A session's avatar on the board: the head of that session's companion, in the colours the
// companion mod picks from the same session id (look.ts), with the face of its state. A session
// that also runs the companion mod shows the same character there. Pure code: no `$`.
//
// The head is the companion's own (companion/hooks/sprites.ts: BODY rows 2 to 13, and the eyes and
// mouths of its poses). A change to the character there belongs here too.

import type { PulseState } from '../types'
import { lookOf } from './look'
import { base64, blend, colorAt, createCanvas, drawSprite, fillRect, rgbOf, svgPaths } from './pixels'
import type { Canvas, RasterFrame } from './pixels'

/** What the look does not change: the eyes and mouth, a glint, the headphone band. */
const FIXED: Readonly<Record<string, string>> = { e: '#1f1b33', w: '#ffffff', P: '#3a3f55' }

/** The companion's head: 16 across, 12 down. */
export const HEAD = { width: 16, height: 12 } as const
const HEAD_ROWS: readonly string[] = [
  '.....PPPPPP.....',
  '...PhhhhhhhhP...',
  '..PhhHHhhhhhhP..',
  '.PhhHhhhhhhhhhP.',
  '.PhhhhsssshhhhP.',
  '.PhhsssssssshhP.',
  'pphsssssssssshpp',
  'pphsssssssssshpp',
  'ppsbssssssssbspp',
  '...ssssssssss...',
  '....ssssssss....',
  '......SSSS......',
]

type Stroke = readonly [x: number, y: number, width: number, height: number, color: string]

/** The face of each state, as the companion makes it: waiting, working, done, oops, idle, and asleep. */
const FACE: Readonly<Record<PulseState, readonly Stroke[]>> = {
  // Eyes front, a smile: the companion while it waits on you.
  needs: [[5, 6, 1, 2, 'e'], [10, 6, 1, 2, 'e'], [6, 9, 1, 1, 'e'], [7, 10, 2, 1, 'e'], [9, 9, 1, 1, 'e']],
  // Eyes on the monitor.
  working: [[6, 6, 1, 2, 'e'], [11, 6, 1, 2, 'e'], [6, 9, 1, 1, 'e'], [7, 10, 2, 1, 'e'], [9, 9, 1, 1, 'e']],
  // Happy eyes: done.
  ready: [[4, 7, 1, 1, 'e'], [5, 6, 1, 1, 'e'], [6, 7, 1, 1, 'e'], [9, 7, 1, 1, 'e'], [10, 6, 1, 1, 'e'], [11, 7, 1, 1, 'e'], [6, 9, 1, 1, 'e'], [7, 10, 2, 1, 'e'], [9, 9, 1, 1, 'e']],
  // A wince and a frown: something went wrong.
  failed: [[4, 5, 1, 1, 'e'], [5, 6, 1, 1, 'e'], [4, 7, 1, 1, 'e'], [11, 5, 1, 1, 'e'], [10, 6, 1, 1, 'e'], [11, 7, 1, 1, 'e'], [7, 9, 2, 1, 'e'], [6, 10, 1, 1, 'e'], [9, 10, 1, 1, 'e']],
  idle: [[5, 6, 1, 2, 'e'], [10, 6, 1, 2, 'e'], [6, 9, 1, 1, 'e'], [7, 10, 2, 1, 'e'], [9, 9, 1, 1, 'e']],
  // Eyes closed, mouth flat.
  offline: [[4, 7, 2, 1, 'e'], [10, 7, 2, 1, 'e'], [7, 10, 2, 1, 'e']],
}

/** The head again at terminal size: 8 across, 6 down, so three text lines hold it. */
export const MINI = { width: 8, height: 6 } as const
const MINI_ROWS: readonly string[] = [
  '.PhhhhP.',
  'PhHhhhhP',
  'phsssshp',
  'psessesp',
  '.ssssss.',
  '.ccCCcc.',
]
/** Asleep: the eyes are a shaded line. */
const MINI_ASLEEP = 'psSssSsp'
/** Which rows a shorter avatar keeps: one text line is the hair over the eyes, two are the head without the hoodie. */
const MINI_KEPT: Readonly<Record<1 | 2 | 3, readonly number[]>> = { 1: [1, 3], 2: [1, 2, 3, 4], 3: [0, 1, 2, 3, 4, 5] }

/** A session gone offline is drawn greyed. */
const GREY = '#4a4d57'

/** The colours of a session's avatar: its look, greyed when it is offline. */
export function avatarColors(sessionId: string, state: PulseState): Readonly<Record<string, string>> {
  const colors = { ...FIXED, ...lookOf(sessionId).colors }
  if (state !== 'offline') return colors
  return Object.fromEntries(Object.entries(colors).map(([letter, color]) => [letter, blend(color, GREY, 0.6)]))
}

/** The head as a canvas, for the tests and the SVG. */
export function paintHead(sessionId: string, state: PulseState): Canvas {
  const colors = avatarColors(sessionId, state)
  const canvas = createCanvas(HEAD.width, HEAD.height)
  drawSprite(canvas, 0, 0, HEAD_ROWS, colors)
  for (const [x, y, width, height, color] of FACE[state]) fillRect(canvas, x, y, width, height, colors[color] ?? color)
  return canvas
}

function kept<T>(cache: Map<string, T>, key: string, make: () => T): T {
  const known = cache.get(key)
  if (known !== undefined) return known
  const made = make()
  // A board shows a handful of sessions; the cap is for a machine that has seen thousands.
  if (cache.size >= 256) cache.clear()
  cache.set(key, made)
  return made
}

const svgCache = new Map<string, string>()
const cellCache = new Map<string, RasterFrame>()

/** The avatar as a small still SVG on no background, `scale` screen pixels to one art pixel. */
export function avatarSvg(sessionId: string, state: PulseState, scale: 1 | 2): string {
  return kept(svgCache, `${lookOf(sessionId).key}|${state}|${scale}`, () =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${HEAD.width * scale}" height="${HEAD.height * scale}" ` +
    `viewBox="0 0 ${HEAD.width} ${HEAD.height}" shape-rendering="crispEdges">${svgPaths(paintHead(sessionId, state))}</svg>`,
  )
}

/** The small head as a canvas, `lines` text lines tall (1 to 3): two pixels to a line. */
export function paintMini(sessionId: string, state: PulseState, lines: number): Canvas {
  const tall: 1 | 2 | 3 = lines >= 3 ? 3 : lines === 2 ? 2 : 1
  const rows = MINI_KEPT[tall].map(at => (at === 3 && state === 'offline' ? MINI_ASLEEP : MINI_ROWS[at] ?? ''))
  const canvas = createCanvas(MINI.width, rows.length)
  drawSprite(canvas, 0, 0, rows, avatarColors(sessionId, state))
  return canvas
}

/** The avatar as terminal cells, `lines` text lines tall (1 to 3). Where nothing is drawn the terminal's own background shows. */
export function avatarCells(sessionId: string, state: PulseState, lines: number): RasterFrame {
  const tall: 1 | 2 | 3 = lines >= 3 ? 3 : lines === 2 ? 2 : 1
  return kept(cellCache, `${lookOf(sessionId).key}|${state === 'offline' ? 'offline' : 'on'}|${tall}`, () => cellsOf(paintMini(sessionId, state, tall)))
}

const UPPER_HALF = 0x2580
const LOWER_HALF = 0x2584
const SPACE = 0x20

/**
 * A canvas as terminal cells, two pixels to a cell, on the pane's own background: a pixel not
 * drawn takes the terminal's default background, never a colour of ours. (`toCells` in pixels.ts
 * fills them with one colour, which suits a picture with a wall behind it and not a head on a pane.)
 */
function cellsOf(canvas: Canvas): RasterFrame {
  const columns = canvas.width
  const rows = Math.ceil(canvas.height / 2)
  const view = new DataView(new ArrayBuffer(columns * rows * 12))
  // What `rgbOf` answers for no colour: the terminal's default.
  const none = rgbOf('')
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < columns; col += 1) {
      const top = colorAt(canvas, col, row * 2)
      const bottom = colorAt(canvas, col, row * 2 + 1)
      const at = (row * columns + col) * 12
      // One half drawn: that half block in its colour, on the default background.
      const glyph = top === '' ? (bottom === '' ? SPACE : LOWER_HALF) : UPPER_HALF
      view.setUint32(at, glyph, true)
      view.setUint32(at + 4, top === '' ? rgbOf(bottom) : rgbOf(top), true)
      view.setUint32(at + 8, top === '' || bottom === '' ? none : rgbOf(bottom), true)
    }
  }
  return { columns, rows, cells: base64(new Uint8Array(view.buffer)) }
}

/** The avatar in words, for a screen reader. */
export function avatarAlt(title: string): string {
  return `${title}'s companion`
}

/** The narrowest pane that still gets avatars: under it the title and the status need the room. */
export const AVATAR_MIN_COLUMNS = 48
