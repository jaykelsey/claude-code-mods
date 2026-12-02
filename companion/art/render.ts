// Draws the mod's icon and the README's sheet of scenes from the mod's own art, so neither can
// drift from what the pane shows. Not part of the mod: nothing here is loaded by Claude Code.
//
//   npx tsx companion/art/render.ts
//
// Writes companion/.claude-plugin/icon.png (512 x 512) and companion/docs/scenes.png.

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

import type { Activity, Badge } from '../types'
import { ART, paintScene } from '../hooks/draw'
import { colorAt, createCanvas, drawSprite, fillRect, rgbOf } from '../hooks/pixels'
import type { Canvas } from '../hooks/pixels'
import { ARMS, BODY, EYES, MOUTH, PALETTE, PERSON, ROOM } from '../hooks/sprites'

const HERE = dirname(fileURLToPath(import.meta.url))

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1

  return c >>> 0
})

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const byte of bytes) c = (CRC[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8)

  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)

  return out
}

/** The canvas as a PNG, each art pixel `scale` screen pixels square. Undrawn pixels are `background`. */
function png(canvas: Canvas, scale: number, background: string): Buffer {
  const width = canvas.width * scale
  const height = canvas.height * scale
  const raw = Buffer.alloc(height * (width * 3 + 1))
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1)
    for (let x = 0; x < width; x++) {
      const rgb = rgbOf(colorAt(canvas, Math.floor(x / scale), Math.floor(y / scale)) || background)
      raw[row + 1 + x * 3] = (rgb >> 16) & 255
      raw[row + 2 + x * 3] = (rgb >> 8) & 255
      raw[row + 3 + x * 3] = rgb & 255
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)

  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', new Uint8Array())])
}

// ---------- the icon ----------

/** The character at its keyboard with a thought rising, on a square of the room's wall. */
function icon(): Canvas {
  const size = 32
  const canvas = createCanvas(size, size, ROOM.wall)
  const x = 5
  const y = 5
  const desk = y + PERSON.height
  fillRect(canvas, 0, desk - 4, size, 4, ROOM.wallLow)
  drawSprite(canvas, x, y, BODY, PALETTE)
  const strokes = (list: readonly (readonly [number, number, number, number, string])[]): void => {
    for (const [dx, dy, w, h, color] of list) fillRect(canvas, x + dx, y + dy, w, h, PALETTE[color] ?? color)
  }
  strokes(EYES.up)
  strokes(MOUTH.smile)
  fillRect(canvas, x + 5, desk - 2, 10, 1, ROOM.keys)
  fillRect(canvas, x + 5, desk - 1, 10, 1, ROOM.keyboard)
  strokes(ARMS.typeA)
  fillRect(canvas, 0, desk, size, 1, ROOM.deskEdge)
  fillRect(canvas, 0, desk + 1, size, 1, ROOM.desk)
  fillRect(canvas, 0, desk + 2, size, size - desk - 2, ROOM.deskFront)
  // The thought: two puffs and a bubble with three dots.
  fillRect(canvas, 23, 9, 1, 1, ROOM.dots)
  fillRect(canvas, 25, 7, 2, 2, ROOM.dots)
  fillRect(canvas, 21, 1, 9, 5, ROOM.dots)
  fillRect(canvas, 22, 0, 7, 7, ROOM.dots)
  for (const dot of [23, 25, 27]) fillRect(canvas, dot, 3, 1, 1, ROOM.frame)

  return canvas
}

// ---------- the sheet of scenes ----------

/** Capitals three pixels wide and five tall, for the sheet's captions only. */
const CAPS: Readonly<Record<string, readonly string[]>> = {
  A: ['.#.', '#.#', '###', '#.#', '#.#'],
  B: ['##.', '#.#', '##.', '#.#', '##.'],
  C: ['.##', '#..', '#..', '#..', '.##'],
  D: ['##.', '#.#', '#.#', '#.#', '##.'],
  E: ['###', '#..', '##.', '#..', '###'],
  F: ['###', '#..', '##.', '#..', '#..'],
  G: ['.##', '#..', '#.#', '#.#', '.##'],
  H: ['#.#', '#.#', '###', '#.#', '#.#'],
  I: ['###', '.#.', '.#.', '.#.', '###'],
  J: ['..#', '..#', '..#', '#.#', '.#.'],
  K: ['#.#', '#.#', '##.', '#.#', '#.#'],
  L: ['#..', '#..', '#..', '#..', '###'],
  M: ['#.#', '###', '###', '#.#', '#.#'],
  N: ['##.', '#.#', '#.#', '#.#', '#.#'],
  O: ['.#.', '#.#', '#.#', '#.#', '.#.'],
  P: ['##.', '#.#', '##.', '#..', '#..'],
  Q: ['.#.', '#.#', '#.#', '.#.', '..#'],
  R: ['##.', '#.#', '##.', '#.#', '#.#'],
  S: ['.##', '#..', '.#.', '..#', '##.'],
  T: ['###', '.#.', '.#.', '.#.', '.#.'],
  U: ['#.#', '#.#', '#.#', '#.#', '###'],
  V: ['#.#', '#.#', '#.#', '#.#', '.#.'],
  W: ['#.#', '#.#', '###', '###', '#.#'],
  X: ['#.#', '#.#', '.#.', '#.#', '#.#'],
  Y: ['#.#', '#.#', '.#.', '.#.', '.#.'],
  Z: ['###', '..#', '.#.', '#..', '###'],
  '+': ['...', '.#.', '###', '.#.', '...'],
}

const SHEET: readonly (readonly [caption: string, activity: Activity, badges: Badge[], isThinking: boolean])[] = [
  ['IDLE', 'idle', [], false],
  ['THINKING', 'thinking', [], true],
  ['ANALYZING', 'analyzing', [], true],
  ['WRITING PYTHON', 'writing', ['python'], false],
  ['WRITING JAVASCRIPT', 'writing', ['javascript'], false],
  ['WRITING TYPESCRIPT', 'writing', ['typescript'], false],
  ['SQL ON SNOWFLAKE', 'querying', ['sql', 'snowflake'], false],
  ['SQL ON BIGQUERY', 'querying', ['sql', 'bigquery'], false],
  ['PYTHON + SNOWFLAKE', 'writing', ['python', 'snowflake'], false],
  ['READING', 'reading', [], false],
  ['SEARCHING', 'searching', [], false],
  ['BROWSING', 'browsing', [], false],
  ['RUNNING A COMMAND', 'running', ['shell'], false],
  ['ANSWERING', 'answering', [], false],
  ['DELEGATING', 'delegating', [], false],
  ['WAITING ON YOU', 'waiting', [], false],
  ['DONE', 'done', [], false],
  ['WENT WRONG', 'oops', [], false],
]

/** Each art pixel is two sheet pixels square, so a caption in single pixels fits under its scene. */
const ZOOM = 2

function sheet(): Canvas {
  const columns = 6
  const gap = 6
  const caption = 12
  const width = ART.width * ZOOM
  const height = ART.height * ZOOM
  const rows = Math.ceil(SHEET.length / columns)
  const canvas = createCanvas(gap + columns * (width + gap), gap + rows * (height + caption + gap), '#15161d')
  SHEET.forEach(([text, activity, badges, isThinking], i) => {
    const x = gap + (i % columns) * (width + gap)
    const y = gap + Math.floor(i / columns) * (height + caption + gap)
    const scene = paintScene({ activity, badges, isThinking }, 0)
    for (let dy = 0; dy < ART.height; dy++) {
      for (let dx = 0; dx < ART.width; dx++) fillRect(canvas, x + dx * ZOOM, y + dy * ZOOM, ZOOM, ZOOM, colorAt(scene, dx, dy))
    }
    let at = x
    for (const ch of text) {
      drawSprite(canvas, at, y + height + 3, CAPS[ch] ?? [], { '#': '#c9cbe0' })
      at += ch === ' ' ? 3 : 4
    }
  })

  return canvas
}

mkdirSync(join(HERE, '..', 'docs'), { recursive: true })
writeFileSync(join(HERE, '..', '.claude-plugin', 'icon.png'), png(icon(), 16, ROOM.wall))
writeFileSync(join(HERE, '..', 'docs', 'scenes.png'), png(sheet(), 2, '#15161d'))
