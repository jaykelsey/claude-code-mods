// The board as plain terminal text, for the standalone window (bin/pulse-watch): a program that
// reads the status files and draws them with no Claude Code session behind it. Pure code: no `$`,
// no Node. The rows, their order and their words are the board's own (model.ts, story.ts), and
// the avatars are the pane's (avatar.ts), written here as ANSI half blocks.

import type { PulseState, Row } from '../types'
import { AVATAR_MIN_COLUMNS, MINI, paintMini } from './avatar'
import { STALE_MS, emptyCounts, foldedWords, glyphOf, peerRow, sortRows, stateWord } from './model'
import type { LiveFile } from './model'
import { colorAt, rgbOf } from './pixels'
import { detailsOf } from './story'

const ESC = '\u001b['
const RESET = `${ESC}0m`
/** SGR codes by state: yellow, blue, green, red, and dim for the quiet ones. */
const STATE_SGR: Readonly<Record<PulseState, string>> = { needs: '33', working: '34', ready: '32', failed: '31', idle: '2', offline: '2' }

/** What the window draws at one look. */
export type Board = {
  /** One string per terminal line, each at most `columns` cells wide. */
  lines: string[]
  /** For the terminal window's title bar, so a window in the background still says who waits. */
  title: string
  /** How many sessions wait on the person: the caller rings when it rises. */
  needs: number
}

/** `text` in at most `width` cells, cut with an ellipsis. The board's text is one cell a character. */
export function fit(text: string, width: number): string {
  if (width <= 0) return ''
  const chars = [...text]
  return chars.length <= width ? text : `${chars.slice(0, Math.max(0, width - 1)).join('')}…`
}

const paint = (text: string, sgr: string, hasColor: boolean): string => (hasColor && sgr !== '' && text !== '' ? `${ESC}${sgr}m${text}${RESET}` : text)

const rgb = (color: string): string => {
  const value = rgbOf(color)
  return `${(value >> 16) & 0xff};${(value >> 8) & 0xff};${value & 0xff}`
}

/** A session's avatar as `lines` strings of MINI.width cells: half blocks in true colour, on the terminal's own background. */
export function avatarText(sessionId: string, state: PulseState, lines: number): string[] {
  const canvas = paintMini(sessionId, state, lines)
  const out: string[] = []
  for (let row = 0; row * 2 < canvas.height; row += 1) {
    let text = ''
    for (let col = 0; col < canvas.width; col += 1) {
      const top = colorAt(canvas, col, row * 2)
      const bottom = colorAt(canvas, col, row * 2 + 1)
      if (top === '' && bottom === '') text += ' '
      else if (top === '') text += `${ESC}38;2;${rgb(bottom)}m▄${RESET}`
      else if (bottom === '') text += `${ESC}38;2;${rgb(top)}m▀${RESET}`
      else text += `${ESC}38;2;${rgb(top)};48;2;${rgb(bottom)}m▀${RESET}`
    }
    out.push(text)
  }
  return out
}

/** The counts as the board's header says them. */
function countsWords(counts: Readonly<Record<PulseState, number>>): string {
  const parts: string[] = []
  for (const state of ['needs', 'working', 'ready', 'failed'] as const) {
    if (counts[state] > 0) parts.push(`${glyphOf(state)} ${counts[state]} ${stateWord(state, counts[state])}`)
  }
  return parts.length === 0 ? 'nothing running' : parts.join(' · ')
}

/** One session: its row, then the lines under it, each `width` cells at most. */
function entryLines(row: Row, width: number, hasColor: boolean): string[] {
  const sgr = STATE_SGR[row.state]
  const tail = `${row.words} ${row.time}`
  // The glyph and a space, then the name, a gap of at least two, then the status and the time.
  const room = Math.max(4, width - 2 - [...fit(tail, Math.max(0, width - 8))].length - 2)
  const name = fit(row.title, room)
  const status = fit(tail, Math.max(0, width - 2 - [...name].length - 2))
  const gap = ' '.repeat(Math.max(2, width - 2 - [...name].length - [...status].length))
  const isLoud = row.state === 'needs' || row.state === 'failed'
  const head =
    `${paint(glyphOf(row.state), sgr, hasColor)} ` +
    paint(name, row.state === 'needs' ? '1' : row.state === 'offline' ? '2' : '', hasColor) +
    gap +
    paint(status, isLoud ? sgr : '2', hasColor)
  const under = detailsOf(row).map(detail => {
    const label = `  ${detail.label} `
    const text = fit(detail.text, Math.max(0, width - label.length))
    return paint(label, '2', hasColor) + paint(text, detail.label === 'Asks' ? '33' : detail.label === 'Goal' ? '' : '2', hasColor)
  })
  return [head, ...under]
}

/**
 * The whole board for a terminal of `columns` by `rows`, at `now`. Every session with a file is
 * here, in the board's order; closed files and files not written for a day are left out. What
 * does not fit the height is counted on one line. `foot` is the caller's last line (the time, the keys).
 */
export function boardText(input: { files: readonly LiveFile[]; now: number; columns: number; rows: number; hasColor: boolean; foot?: string }): Board {
  const columns = Math.max(20, Math.floor(input.columns))
  const seen = new Set<string>()
  const peers: { row: Row; since: number }[] = []
  for (const file of input.files) {
    if (file.closed === true || seen.has(file.id) || input.now - file.beat >= STALE_MS) continue
    seen.add(file.id)
    const row = peerRow(file, input.now)
    peers.push({ row, since: row.state === 'offline' ? file.beat : file.since })
  }
  const sorted = sortRows(peers)
  const counts = emptyCounts()
  for (const row of sorted) counts[row.state] += 1

  const words = countsWords(counts)
  const lines: string[] = [`${paint('Sessions', '1', input.hasColor)}  ${paint(fit(words, columns - 10), '2', input.hasColor)}`, '']
  if (sorted.length === 0) lines.push(paint(fit('No session on this machine right now.', columns), '2', input.hasColor))

  // Avatars need true colour and the room; without either the rows stand alone.
  const hasFaces = input.hasColor && columns >= AVATAR_MIN_COLUMNS
  const width = hasFaces ? columns - MINI.width - 1 : columns
  // Kept free under an entry: its blank line, a line for what did not fit, and the caller's foot under a blank.
  const floor = (input.foot === undefined ? 0 : 2) + 2
  const left: Row[] = []
  for (const row of sorted) {
    const entry = entryLines(row, width, input.hasColor)
    if (left.length > 0 || lines.length + entry.length + floor > Math.max(8, Math.floor(input.rows))) {
      left.push(row)
      continue
    }
    const faces = hasFaces ? avatarText(row.id, row.state, entry.length) : []
    entry.forEach((text, at) => lines.push(hasFaces ? `${faces[at] ?? ' '.repeat(MINI.width)} ${text}` : text))
    lines.push('')
  }
  if (left.length > 0) lines.push(paint(fit(foldedWords(left), columns), '2', input.hasColor))
  if (input.foot !== undefined) {
    if (lines[lines.length - 1] !== '') lines.push('')
    lines.push(paint(fit(input.foot, columns), '2', input.hasColor))
  }

  const title = counts.needs > 0 ? `▲ ${counts.needs} ${stateWord('needs', counts.needs)} · Sessions` : `Sessions · ${words.replace(/[▲◐✓✕] /g, '')}`
  return { lines, title, needs: counts.needs }
}

/** Text safe for a terminal title: no control characters, so nothing in it ends the title early. */
export function titleSafe(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, 80)
}
