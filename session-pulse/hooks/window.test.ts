import { describe, expect, test } from 'claude-code/testing'

import { MINI } from './avatar'
import type { LiveFile } from './model'
import { parseArgs } from './model'
import { windowCommand } from './register'
import { avatarText, boardText, fit, titleSafe } from './window'

const T0 = 1_800_000_000_000
const file = (one: Partial<LiveFile> & { id: string }): LiveFile => ({ v: 1, beat: T0, every: 2000, project: 'web-app', state: 'idle', since: T0 - 60_000, words: 'Idle', ...one })
/** A line as a person reads it: without the colour codes. */
const plain = (line: string): string => line.replace(/\u001b\[[0-9;]*m/g, '')
const FILES: LiveFile[] = [
  file({ id: 'p1', state: 'working', words: 'Running Edit', title: 'Docs site', goal: 'Rewrite the install guide', now: 'Editing quickstart.md', since: T0 - 120_000 }),
  file({ id: 'p2', state: 'needs', words: 'Answer a question', title: 'Billing API', goal: 'Move invoice export to the queue', ask: 'Which queue library?', since: T0 - 360_000 }),
  file({ id: 'p3', state: 'ready', words: 'Ready', title: 'Data pipeline', goal: 'Find why the load doubles rows', last: 'Fixed the join', since: T0 - 660_000 }),
  file({ id: 'p4', state: 'idle', words: 'Idle', title: 'Old notes', goal: 'Tidy the notes' }),
  file({ id: 'gone', title: 'Mobile app', beat: T0 - 3_600_000, since: T0 - 7_200_000 }),
]

describe('the board in its own window', () => {
  test('plain text: the header, then every session in the board\'s order with its lines, a blank line between', () => {
    const board = boardText({ files: FILES, now: T0, columns: 60, rows: 40, hasColor: false })
    expect(board.lines).toEqual([
      'Sessions  ▲ 1 needs you · ◐ 1 working · ✓ 1 ready',
      '',
      '▲ Billing API                    Answer a question waited 6m',
      '  Goal Move invoice export to the queue',
      '  Asks Which queue library?',
      '',
      '◐ Docs site                                  Running Edit 2m',
      '  Goal Rewrite the install guide',
      '  Now Editing quickstart.md',
      '',
      '✓ Data pipeline                                Ready 11m ago',
      '  Goal Find why the load doubles rows',
      '  Last Fixed the join',
      '',
      '○ Old notes                                          Idle 1m',
      '',
      '◌ Mobile app                                      Offline 1h',
      '',
    ])
    expect(board.needs).toBe(1)
    expect(board.title).toBe('▲ 1 needs you · Sessions')
  })

  test('no line is wider than the window, at any width', () => {
    for (const columns of [20, 31, 47, 48, 80, 200]) {
      for (const hasColor of [false, true]) {
        const board = boardText({ files: FILES, now: T0, columns, rows: 60, hasColor, foot: '12:00:00 · q quits' })
        for (const line of board.lines) expect([...plain(line)].length <= columns, `${columns}: ${plain(line)}`).toBe(true)
      }
    }
  })

  test('with colour and the room, each session has its avatar, as tall as its lines; the words are the same', () => {
    const bare = boardText({ files: FILES, now: T0, columns: 70, rows: 40, hasColor: false })
    const drawn = boardText({ files: FILES, now: T0, columns: 70 + MINI.width + 1, rows: 40, hasColor: true })
    expect(drawn.lines.map(line => plain(line).slice(MINI.width + 1)).slice(2)).toEqual(bare.lines.slice(2))
    const billing = drawn.lines.findIndex(line => plain(line).includes('Billing API'))
    expect(drawn.lines.slice(billing, billing + 3)).toEqual(avatarText('p2', 'needs', 3).map((face, at) => `${face} ${drawn.lines[billing + at]?.slice(face.length + 1)}`))
    // Under the width the pane also needs for avatars, none is drawn.
    const narrow = boardText({ files: FILES, now: T0, columns: 47, rows: 40, hasColor: true })
    expect(narrow.lines.some(line => line.includes('▀') || line.includes('▄'))).toBe(false)
  })

  test('an avatar is half blocks in true colour, eight cells a line, and differs between sessions', () => {
    for (const lines of [1, 2, 3]) {
      const face = avatarText('p1', 'working', lines)
      expect(face).toHaveLength(lines)
      for (const row of face) expect([...plain(row)]).toHaveLength(MINI.width)
    }
    expect(avatarText('p1', 'working', 3).join()).toContain('\u001b[38;2;')
    expect(avatarText('p1', 'working', 3)).not.toEqual(avatarText('p2', 'working', 3))
    expect(avatarText('p1', 'working', 3)).not.toEqual(avatarText('p1', 'offline', 3))
  })

  test('what does not fit the height is counted on one line, above the foot', () => {
    const board = boardText({ files: FILES, now: T0, columns: 60, rows: 16, hasColor: false, foot: '12:00:00 · q quits' })
    expect(board.lines.length <= 16).toBe(true)
    expect(board.lines.slice(-3)).toEqual(['+1 ready, 1 idle, 1 offline', '', '12:00:00 · q quits'])
    // The count is of every session, shown or not.
    expect(board.lines[0]).toContain('✓ 1 ready')
  })

  test('closed files and files a day old are left out; with none, it says so', () => {
    const board = boardText({ files: [file({ id: 'shut', closed: true }), file({ id: 'old', beat: T0 - 25 * 3_600_000 })], now: T0, columns: 60, rows: 30, hasColor: false })
    expect(board.lines).toEqual(['Sessions  nothing running', '', 'No session on this machine right now.'])
    expect(board.title).toBe('Sessions · nothing running')
    expect(board.needs).toBe(0)
  })

  test('a session\'s words cannot leave their line or end the title', () => {
    const board = boardText({ files: [file({ id: 'p9', state: 'working', title: 'x'.repeat(200), goal: 'y'.repeat(400) })], now: T0, columns: 40, rows: 30, hasColor: false })
    for (const line of board.lines) expect([...line].length <= 40).toBe(true)
    expect(fit('abcdef', 4)).toBe('abc…')
    expect(fit('abc', 4)).toBe('abc')
    expect(titleSafe('a\u0007b\u001bc')).toBe('a b c')
  })
})

describe('/pulse window', () => {
  test('the command is parsed, and names the program in the mod\'s own folder', () => {
    expect(parseArgs('window')).toEqual({ kind: 'window' })
    expect(parseArgs('window now').kind).toBe('bad')
    expect(windowCommand('/home/u/.claude/plugins/session-pulse/')).toBe('node "/home/u/.claude/plugins/session-pulse/bin/pulse-watch.mjs"')
  })
})
