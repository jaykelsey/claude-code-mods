// pulse-watch: the session-pulse board in a terminal window of its own, with no Claude Code
// session behind it. It reads the status files the sessions write (~/.claude/session-pulse/live),
// draws them every two seconds, and writes nothing: no file, no network, no model call.
//
// This is the source. bin/pulse-watch.mjs is the same program bundled for plain Node, built with:
//   bun build session-pulse/bin/pulse-watch.ts --target=node --outfile session-pulse/bin/pulse-watch.mjs

import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { isLiveName, liveDirOf, parseFile } from '../hooks/model'
import type { LiveFile } from '../hooks/model'
import { boardText, titleSafe } from '../hooks/window'

const HELP = `pulse-watch: the session-pulse board in its own terminal window.

  node pulse-watch.mjs [--once] [--bell] [--no-color] [--dir <folder>]

  --once       print the board once and exit
  --bell       ring the terminal bell when another session starts to wait on you
  --no-color   plain text, no avatars (also when NO_COLOR is set or the output is not a terminal)
  --dir        the folder of status files (default: ~/.claude/session-pulse/live)

Keys: q or Ctrl+C quits. It only reads the status files; it writes and sends nothing.`

const REFRESH_MS = 2_000
/** A status file is a few hundred bytes: anything much larger is not one. */
const MAX_BYTES = 65_536

const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write(`${HELP}\n`)
  process.exit(0)
}
const dirAt = args.indexOf('--dir')
const dir = dirAt >= 0 && args[dirAt + 1] !== undefined ? String(args[dirAt + 1]) : liveDirOf(homedir())
const isOnce = args.includes('--once')
const hasBell = args.includes('--bell')
const isTerminal = process.stdout.isTTY === true
const hasColor = isTerminal && !args.includes('--no-color') && process.env['NO_COLOR'] === undefined

/** Every status file in the folder, read whole: regular files named for a session id, never a link. */
function readFiles(now: number): LiveFile[] {
  let names: string[] = []
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  const files: LiveFile[] = []
  for (const name of names) {
    if (!isLiveName(name)) continue
    try {
      const path = join(dir, name)
      const stat = lstatSync(path)
      if (!stat.isFile() || stat.size === 0 || stat.size > MAX_BYTES) continue
      const file = parseFile(readFileSync(path, 'utf8'), now)
      // A file names the session it is for: one that names another is not that session's.
      if (file !== undefined && `${file.id}.json` === name) files.push(file)
    } catch {
      // Removed or half written between the listing and the read: the next look has it.
    }
  }
  return files
}

const clock = (now: number): string => new Date(now).toTimeString().slice(0, 8)

let lastNeeds = 0
let lastTitle = ''

function draw(): void {
  const now = Date.now()
  const columns = process.stdout.columns ?? 80
  const rows = process.stdout.rows ?? 24
  const foot = isOnce ? undefined : `${clock(now)} · q quits`
  const board = boardText({ files: readFiles(now), now, columns, rows: isOnce ? Number.MAX_SAFE_INTEGER : rows, hasColor, foot })
  if (isOnce || !isTerminal) {
    process.stdout.write(`${board.lines.join('\n')}\n`)
    return
  }
  let out = '\u001b[H'
  for (const line of board.lines.slice(0, rows)) out += `${line}\u001b[K\r\n`
  out += '\u001b[J'
  if (board.title !== lastTitle) {
    out += `\u001b]0;${titleSafe(board.title)}\u0007`
    lastTitle = board.title
  }
  if (hasBell && board.needs > lastNeeds) out += '\u0007'
  lastNeeds = board.needs
  process.stdout.write(out)
}

if (isOnce || !isTerminal) {
  draw()
  process.exit(0)
}

let isOver = false
function leave(): void {
  if (isOver) return
  isOver = true
  // Back to the screen as it was, with the cursor.
  process.stdout.write('\u001b[?25h\u001b[?1049l')
  process.exit(0)
}

process.stdout.write('\u001b[?1049h\u001b[?25l')
process.on('SIGINT', leave)
process.on('SIGTERM', leave)
process.on('SIGHUP', leave)
process.stdout.on('resize', draw)
if (process.stdin.isTTY === true) {
  process.stdin.setRawMode(true)
  process.stdin.resume()
  process.stdin.on('data', (data: Buffer) => {
    const key = data.toString()
    if (key === 'q' || key === 'Q' || key === '\u0003') leave()
  })
}
draw()
setInterval(draw, REFRESH_MS)
