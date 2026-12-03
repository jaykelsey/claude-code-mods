// What the companion draws, from what it shows: the face in the row above the prompt, and the
// pane's picture as a pixel canvas, as SVG (desktop, VS Code) and as terminal cells. Pure code: no `$`.

import type { Activity, Badge, Database, Job, Language, Now } from '../types'
import { BADGE_NAME, MAX_JOBS, bubbleLines } from './activity'
import { DEFAULT_LOOK } from './look'
import type { Look } from './look'
import { createCanvas, drawSprite, fillRect, setPixel, svgPaths, toCells } from './pixels'
import type { Canvas, RasterFrame } from './pixels'
import { ARMS, BODY, DATABASE_AT, DATABASE_GLYPH, EYES, FONT, GLYPH, LANGUAGE_TILE, MONITOR, MOUTH, PALETTE, PERSON, POSES, ROOM, SCREEN } from './sprites'
import type { Stroke } from './sprites'

/** The face in the row above the prompt, in the terminal: plain ASCII, five columns. */
export const FACE_TEXT: Readonly<Record<Activity, string>> = {
  idle: '(^_^)',
  working: '(o_o)',
  thinking: '(-_-)',
  analyzing: '(o_O)',
  writing: '(o_o)',
  querying: '(o_o)',
  reading: '(O_O)',
  searching: '(O_O)',
  browsing: '(O_O)',
  running: '(o_o)',
  answering: '(^o^)',
  delegating: '(^_^)',
  waiting: '(?_?)',
  done: '(^v^)',
  oops: '(x_x)',
}

/** The row's sentence, cut to what a band of `columns` has room for beside the face and the button. */
export function bandLabel(label: string, columns: number): string {
  const room = Math.max(12, Math.floor(columns) - 22)

  return label.length <= room ? label : `${label.slice(0, room - 1)}…`
}

// ---------- the picture ----------

/** The picture, in art pixels. A terminal cell holds one across and two down. */
export const ART = { width: 38, height: 28 } as const
/** Screen pixels to one art pixel, on desktop and in VS Code. */
export const SVG_SCALE = 6
/** How long each of a pose's two frames shows. */
export const FRAME_MS = 450
/** Where the desk's top edge is. */
const DESK_Y = 22

/** What the picture shows: the activity, its badges, and whether a thought is rising. */
export type Scene = { readonly activity: Activity; readonly badges: readonly Badge[]; readonly isThinking: boolean }

const LANGUAGES: ReadonlySet<string> = new Set(Object.keys(LANGUAGE_TILE))

export const languageOf = (badges: readonly Badge[]): Language | undefined => badges.find((badge): badge is Language => LANGUAGES.has(badge))
export const databaseOf = (badges: readonly Badge[]): Database | undefined => badges.find((badge): badge is Database => !LANGUAGES.has(badge))

/** The sprite colours for a look: the palette, with the look's hair, hoodie, headphones and skin. */
export function paletteOf(look: Look = DEFAULT_LOOK): Readonly<Record<string, string>> {
  return look === DEFAULT_LOOK ? PALETTE : { ...PALETTE, ...look.colors }
}

function strokes(canvas: Canvas, list: readonly Stroke[], colors: Readonly<Record<string, string>> = PALETTE): void {
  for (const [x, y, width, height, color] of list) fillRect(canvas, PERSON.x + x, PERSON.y + y, width, height, colors[color] ?? color)
}

/** A text in the badge font, its top left at (x, y). */
function letters(canvas: Canvas, x: number, y: number, text: string, ink: string): void {
  let at = x
  for (const ch of text) {
    drawSprite(canvas, at, y, FONT[ch] ?? [], { '#': ink })
    at += 4
  }
}

function paintRoom(canvas: Canvas): void {
  fillRect(canvas, 0, 0, ART.width, DESK_Y, ROOM.wall)
  fillRect(canvas, 0, DESK_Y - 4, ART.width, 4, ROOM.wallLow)
  fillRect(canvas, 0, DESK_Y, ART.width, 1, ROOM.deskEdge)
  fillRect(canvas, 0, DESK_Y + 1, ART.width, 1, ROOM.desk)
  fillRect(canvas, 0, DESK_Y + 2, ART.width, ART.height - DESK_Y - 2, ROOM.deskFront)
}

function paintMonitor(canvas: Canvas, scene: Scene, frame: 0 | 1): void {
  const { x, y, width, height } = MONITOR
  fillRect(canvas, x, y, width, height, ROOM.frame)
  fillRect(canvas, x, y, width, 1, ROOM.frameLit)
  // The stand and its foot, on the desk.
  fillRect(canvas, x + 6, y + height, 3, DESK_Y - y - height - 1, ROOM.frame)
  fillRect(canvas, x + 4, DESK_Y - 1, 7, 1, ROOM.frameLit)
  const language = languageOf(scene.badges)
  const tile = language === undefined ? undefined : LANGUAGE_TILE[language]
  fillRect(canvas, x + 1, y + 1, width - 2, height - 2, tile?.paper ?? ROOM.screen)
  const left = x + 2
  const top = y + 2
  if (tile !== undefined) {
    const span = tile.text.length * 4 - 1
    letters(canvas, left + Math.floor((GLYPH.width - span) / 2), top + 1, tile.text, tile.ink)

    return
  }
  const art = SCREEN[scene.activity]
  drawSprite(canvas, left, top, art.frames[frame], { '#': art.ink })
}

function paintDatabase(canvas: Canvas, database: Database, frame: 0 | 1): void {
  const glyph = DATABASE_GLYPH[database]
  drawSprite(canvas, DATABASE_AT.x, DATABASE_AT.y, glyph.rows, { '#': glyph.ink })
  // A dotted line down to the monitor: the code on it talks to this.
  setPixel(canvas, DATABASE_AT.x + 3, DATABASE_AT.y + 7, frame === 0 ? glyph.ink : ROOM.wall)
}

function paintPerson(canvas: Canvas, scene: Scene, frame: 0 | 1, colors: Readonly<Record<string, string>>): void {
  const pose = POSES[scene.activity]
  drawSprite(canvas, PERSON.x, PERSON.y, BODY, colors)
  strokes(canvas, EYES[pose.eyes[frame]], colors)
  strokes(canvas, MOUTH[pose.mouth[frame]], colors)
  // The keyboard sits on the desk in front of the hoodie; the hands come down onto it.
  fillRect(canvas, PERSON.x + 5, DESK_Y - 2, 10, 1, ROOM.keys)
  fillRect(canvas, PERSON.x + 5, DESK_Y - 1, 10, 1, ROOM.keyboard)
  strokes(canvas, ARMS[pose.arms[frame]], colors)
}

function paintExtras(canvas: Canvas, scene: Scene, frame: 0 | 1): void {
  if (scene.isThinking) {
    // Three puffs from the head up to the corner, where the bubble is.
    const puffs: readonly (readonly [number, number, number])[] = [
      [19, 5, 1],
      [21, 3, 2],
      [24, 0, 3],
    ]
    puffs.forEach(([x, y, size], i) => {
      if (frame === 1 && i === 2) return
      fillRect(canvas, x, y, size, size, ROOM.dots)
    })
  }
  if (scene.activity === 'oops') strokes(canvas, [[17, frame === 0 ? 3 : 4, 1, 2, 't']])
  if (scene.activity === 'done') {
    strokes(canvas, frame === 0 ? [[4, 1, 1, 1, 'y'], [16, 2, 1, 1, 'y'], [10, 0, 1, 1, 'y']] : [[3, 2, 1, 1, 'y'], [17, 1, 1, 1, 'y'], [9, 0, 1, 1, 'y']])
  }
}

/** One frame of the picture. The look is the session's: its companion's hair, hoodie, headphones and skin. */
export function paintScene(scene: Scene, frame: 0 | 1, look: Look = DEFAULT_LOOK): Canvas {
  const canvas = createCanvas(ART.width, ART.height)
  paintRoom(canvas)
  paintMonitor(canvas, scene, frame)
  const database = databaseOf(scene.badges)
  if (database !== undefined && !scene.isThinking) paintDatabase(canvas, database, frame)
  paintPerson(canvas, scene, frame, paletteOf(look))
  paintExtras(canvas, scene, frame)

  return canvas
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(2).replace(/\.?0+$/, '')}s`

const sceneKey = (scene: Scene, look: Look): string => `${scene.activity}|${scene.badges.join()}|${scene.isThinking}|${look.key}`

/** A drawing kept by what it shows: the pane redraws at every line of thinking, the picture only when the scene changes. */
function kept<T>(cache: Map<string, T>, key: string, make: () => T): T {
  const known = cache.get(key)
  if (known !== undefined) return known
  const made = make()
  // Scenes are few (an activity and its badges); the cap is for safety, not for use.
  if (cache.size >= 96) cache.clear()
  cache.set(key, made)

  return made
}

const svgCache = new Map<string, string>()
const cellCache = new Map<string, RasterFrame>()
const headCache = new Map<string, string>()

/**
 * The picture as an SVG document: the two frames take turns by SMIL, which runs in an image.
 * Under `prefers-reduced-motion` the second frame is never shown.
 */
export function sceneSvg(scene: Scene, look: Look = DEFAULT_LOOK): string {
  return kept(svgCache, sceneKey(scene, look), () => {
    const first = svgPaths(paintScene(scene, 0, look))
    const second = svgPaths(paintScene(scene, 1, look))
    const dur = seconds(FRAME_MS * 2)
    const frames =
      first === second
        ? `<g>${first}</g>`
        : `<g>${first}</g><g class="b" opacity="0">${second}` +
          `<animate attributeName="opacity" values="0;1" dur="${dur}" calcMode="discrete" repeatCount="indefinite"/></g>`

    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${ART.width * SVG_SCALE}" height="${ART.height * SVG_SCALE}" ` +
      `viewBox="0 0 ${ART.width} ${ART.height}" shape-rendering="crispEdges">` +
      `<style>@media (prefers-reduced-motion:reduce){.b{display:none}}</style>${frames}</svg>`
    )
  })
}

/** The picture as terminal cells: the first frame, still. */
export function sceneCells(scene: Scene, look: Look = DEFAULT_LOOK): RasterFrame {
  return kept(cellCache, sceneKey(scene, look), () => toCells(paintScene(scene, 0, look), [], ROOM.wall))
}

/** The head alone, for the row above the prompt on desktop and in VS Code: its box in art pixels, and on screen. */
export const HEAD = { x: PERSON.x + 2, y: 2, width: 16, height: 12, scale: 2 } as const

/** The face of an activity as a small still SVG, on no background. */
export function headSvg(activity: Activity, look: Look = DEFAULT_LOOK): string {
  return kept(headCache, `${activity}|${look.key}`, () => {
    const pose = POSES[activity]
    const colors = paletteOf(look)
    const canvas = createCanvas(ART.width, ART.height)
    // Down to the chin: what is below is outside the image.
    drawSprite(canvas, PERSON.x, PERSON.y, BODY, colors, HEAD.y + HEAD.height)
    strokes(canvas, EYES[pose.eyes[0]], colors)
    strokes(canvas, MOUTH[pose.mouth[0]], colors)

    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${HEAD.width * HEAD.scale}" height="${HEAD.height * HEAD.scale}" ` +
      `viewBox="${HEAD.x} ${HEAD.y} ${HEAD.width} ${HEAD.height}" shape-rendering="crispEdges">${svgPaths(canvas)}</svg>`
    )
  })
}

/** The picture in words, for a screen reader. */
export function sceneAlt(now: { readonly label: string; readonly badges: readonly Badge[] }): string {
  const badges = now.badges.map(badge => BADGE_NAME[badge]).join(' and ')

  return `The companion at its desk. ${now.label}.${badges === '' ? '' : ` On its screen: ${badges}.`}`
}

// ---------- the pane ----------

/** The picture's width in pane columns, on every surface: a cell an art pixel, or SVG_SCALE screen pixels. */
export const PICTURE_COLUMNS = ART.width
/** The narrowest thought bubble that still reads. */
const MIN_BUBBLE = 24
/** The widest: a line longer than this is hard to follow. */
const MAX_BUBBLE = 72

/** Where the bubble goes and how much it holds, for a pane `columns` wide. */
export type PaneLayout = { isBeside: boolean; bubbleColumns: number; bubbleLines: number }

export function paneLayout(columns: number): PaneLayout {
  // A border and a column of padding on each side.
  const frame = 4
  const beside = Math.floor(columns) - PICTURE_COLUMNS - 2 - frame
  if (beside >= MIN_BUBBLE) return { isBeside: true, bubbleColumns: Math.min(MAX_BUBBLE, beside), bubbleLines: 10 }

  return { isBeside: false, bubbleColumns: Math.max(8, Math.min(MAX_BUBBLE, Math.floor(columns) - frame)), bubbleLines: 6 }
}

/** The thought bubble: a heading and its lines. */
export type Bubble = { title: string; lines: string[] }

/**
 * What the bubble says. With thinking text: its last lines, under "Thinking" while it is being
 * thought and "Last thought" once the session acts on it. With none (the model sent none, or the
 * thoughts are hidden): that it is thinking, and for how long. Between thoughts: no bubble.
 */
export function bubbleOf(
  now: Pick<Now, 'isThinking'>,
  thought: string,
  options: { layout: PaneLayout; seconds: number; isHidden: boolean },
): Bubble | undefined {
  const lines = options.isHidden ? [] : bubbleLines(thought, options.layout.bubbleColumns, options.layout.bubbleLines)
  if (lines.length > 0) return { title: now.isThinking ? 'Thinking' : 'Last thought', lines }
  if (!now.isThinking) return undefined
  const time = options.seconds > 0 ? ` · ${options.seconds}s` : ''

  return { title: `Thinking${time}`, lines: [options.isHidden ? '(thoughts hidden)' : '…'] }
}

/** The badges in words: what the letters and glyphs on the monitor stand for. */
export function legendOf(badges: readonly Badge[]): string {
  return badges.map(badge => BADGE_NAME[badge]).join(' · ')
}

// ---------- background jobs ----------

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS

/** How long a job has been running: `14s`, `2m`, `1h`, `1h 5m`. */
export function ageOf(since: number, now: number): string {
  const ms = Math.max(0, now - since)
  if (ms < MINUTE_MS) return `${Math.floor(ms / 1000)}s`
  if (ms < HOUR_MS) return `${Math.floor(ms / MINUTE_MS)}m`
  const hours = Math.floor(ms / HOUR_MS)
  const minutes = Math.floor((ms % HOUR_MS) / MINUTE_MS)

  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`
}

/** The time left: Haiku's guess counting down, or that none was given. */
export function leftOf(job: Pick<Job, 'estimate'>, now: number): string {
  const estimate = job.estimate
  if (estimate.status === 'asking') return 'estimating…'
  if (estimate.status === 'none') return 'no estimate'
  const left = estimate.minutes - (now - estimate.at) / MINUTE_MS
  if (left <= 0) return 'past the estimate'

  return `about ${Math.ceil(left)}m left`
}

/** When the engine will kill the job, which is not the guess. */
export function stopsOf(stopAt: number, now: number): string {
  const left = stopAt - now
  if (left <= 0) return 'stops now'
  if (left < MINUTE_MS) return `stops by ${Math.max(1, Math.ceil(left / 1000))}s`
  if (left < HOUR_MS) return `stops by ${Math.ceil(left / MINUTE_MS)}m`
  const hours = Math.floor(left / HOUR_MS)
  const minutes = Math.ceil((left % HOUR_MS) / MINUTE_MS)
  if (minutes >= 60) return `stops by ${hours + 1}h`

  return minutes === 0 ? `stops by ${hours}h` : `stops by ${hours}h ${minutes}m`
}

/** The row's sentence when the main session is idle and one or more jobs run. */
export function jobSentence(jobs: readonly Job[], now: number): string | undefined {
  const first = jobs[0]
  if (first === undefined) return undefined
  if (jobs.length === 1) return `${first.name} · ${leftOf(first, now)}`

  return `${jobs.length} running · ${jobs
    .slice(0, 2)
    .map(job => job.name)
    .join(', ')}`
}

/**
 * A second line under the row, when the row's own sentence is not already the job.
 * One job repeats its sentence. Several say how many are still running.
 */
export function jobExtra(jobs: readonly Job[], now: number, label: string): string | undefined {
  const sentence = jobSentence(jobs, now)
  if (sentence === undefined || sentence === label) return undefined

  return jobs.length === 1 ? sentence : `${jobs.length} still running`
}

/** One job as the pane shows it: its name, its latest update, its age, the time left, and a kill deadline. */
export function jobLines(job: Job, now: number): string[] {
  const lines = [job.name]
  if (job.update !== '') lines.push(job.update)
  lines.push(`running ${ageOf(job.since, now)}`, leftOf(job, now))
  if (job.estimate.status === 'guess' && job.estimate.rationale !== '') lines.push(job.estimate.rationale)
  if (job.stopAt !== undefined) lines.push(stopsOf(job.stopAt, now))

  return lines
}

export type JobBlock = { readonly id: string; readonly lines: readonly string[] }

/** The pane's jobs, oldest first, at most MAX_JOBS of them. `more` is how many did not fit. */
export function jobBlocks(jobs: readonly Job[], now: number): { blocks: JobBlock[]; more: number } {
  return {
    blocks: jobs.slice(0, MAX_JOBS).map(job => ({ id: job.id, lines: jobLines(job, now) })),
    more: Math.max(0, jobs.length - MAX_JOBS),
  }
}
