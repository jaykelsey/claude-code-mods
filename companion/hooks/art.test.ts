import { describe, expect, test } from 'claude-code/testing'

import type { Activity, Badge, Job } from '../types'
import { BADGE_NAME } from './activity'
import {
  ART,
  FACE_TEXT,
  HEAD,
  PICTURE_COLUMNS,
  SVG_SCALE,
  ageOf,
  bubbleOf,
  databaseOf,
  headSvg,
  jobBlocks,
  jobExtra,
  jobLines,
  jobSentence,
  languageOf,
  leftOf,
  legendOf,
  paintScene,
  paneLayout,
  sceneAlt,
  sceneCells,
  sceneSvg,
} from './draw'
import type { Scene } from './draw'
import { DEFAULT_LOOK, LOOKS, lookOf } from './look'
import { colorAt } from './pixels'
import { decode } from './pixels.test'
import { ARMS, BODY, DATABASE_AT, DATABASE_GLYPH, EYES, FONT, GLYPH, LANGUAGE_TILE, MONITOR, MOUTH, PALETTE, PERSON, POSES, ROOM, SCREEN } from './sprites'

const ACTIVITIES = Object.keys(FACE_TEXT) as Activity[]
const scene = (activity: Activity, badges: Badge[] = [], isThinking = false): Scene => ({ activity, badges, isThinking })

/** Every color the canvas holds. */
function colorsOf(canvas: ReturnType<typeof paintScene>): Set<string> {
  const seen = new Set<string>()
  for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) seen.add(colorAt(canvas, x, y))

  return seen
}

describe('the art as authored', () => {
  test('the body is a full grid of palette colors', () => {
    expect(BODY).toHaveLength(PERSON.height)
    for (const row of BODY) {
      expect(row).toHaveLength(PERSON.width)
      for (const ch of row) expect(ch === '.' || PALETTE[ch] !== undefined, ch).toBe(true)
    }
  })

  test('every face and arm stays inside the person, in palette colors', () => {
    for (const part of [EYES, MOUTH, ARMS]) {
      for (const [name, strokes] of Object.entries(part)) {
        for (const [x, y, width, height, color] of strokes) {
          expect(x >= 0 && y >= 0 && x + width <= PERSON.width && y + height <= PERSON.height, name).toBe(true)
          expect(PALETTE[color], `${name}: ${color}`).toBeDefined()
        }
      }
    }
  })

  test('every activity has a pose and a screen, each of two frames', () => {
    for (const activity of ACTIVITIES) {
      const pose = POSES[activity]
      for (const frame of [0, 1] as const) {
        expect(EYES[pose.eyes[frame]], activity).toBeDefined()
        expect(MOUTH[pose.mouth[frame]], activity).toBeDefined()
        expect(ARMS[pose.arms[frame]], activity).toBeDefined()
        const rows = SCREEN[activity].frames[frame]
        expect(rows).toHaveLength(GLYPH.height)
        for (const row of rows) expect(row, activity).toHaveLength(GLYPH.width)
      }
    }
  })

  test('the badge letters are three by five, and every tile fits the screen', () => {
    for (const rows of Object.values(FONT)) {
      expect(rows).toHaveLength(5)
      for (const row of rows) expect(row).toHaveLength(3)
    }
    for (const tile of Object.values(LANGUAGE_TILE)) {
      expect(tile.text.length * 4 - 1 <= GLYPH.width, tile.text).toBe(true)
      for (const ch of tile.text) expect(FONT[ch], ch).toBeDefined()
    }
    expect(GLYPH.width).toBe(MONITOR.width - 4)
    expect(GLYPH.height).toBe(MONITOR.height - 4)
  })

  test('a database glyph is seven by seven and sits above the monitor', () => {
    for (const glyph of Object.values(DATABASE_GLYPH)) {
      expect(glyph.rows).toHaveLength(7)
      for (const row of glyph.rows) expect(row).toHaveLength(7)
    }
    expect(DATABASE_AT.y + 7 < MONITOR.y).toBe(true)
    expect(DATABASE_AT.x >= MONITOR.x && DATABASE_AT.x + 7 <= MONITOR.x + MONITOR.width).toBe(true)
  })

  test('every badge has a name, and is a language or a database', () => {
    for (const badge of Object.keys(BADGE_NAME) as Badge[]) {
      const isLanguage = languageOf([badge]) !== undefined
      expect(isLanguage ? LANGUAGE_TILE[badge as keyof typeof LANGUAGE_TILE] : DATABASE_GLYPH[badge as keyof typeof DATABASE_GLYPH], badge).toBeDefined()
      expect(isLanguage).toBe(databaseOf([badge]) === undefined)
    }
  })
})

describe('the picture', () => {
  test('every activity paints a full canvas, and no two activities look alike', () => {
    const seen = new Map<string, Activity>()
    for (const activity of ACTIVITIES) {
      const canvas = paintScene(scene(activity), 0)
      expect([canvas.width, canvas.height]).toEqual([ART.width, ART.height])
      // The room is painted edge to edge: no pixel is left for the pane's own background.
      expect(colorsOf(canvas).has('')).toBe(false)
      const markup = sceneSvg(scene(activity))
      // Writing with no language and reading both show a page; running and a bare query both show a prompt.
      const twin = seen.get(markup)
      if (twin !== undefined) expect([twin, activity].join(), 'look alike').toMatch(/^(writing,querying|querying,running)$/)
      seen.set(markup, activity)
    }
    expect(seen.size >= ACTIVITIES.length - 1).toBe(true)
  })

  test('writing Python shows the Python tile on the monitor', () => {
    const tile = LANGUAGE_TILE.python
    const canvas = paintScene(scene('writing', ['python']), 0)
    expect(colorAt(canvas, MONITOR.x + 1, MONITOR.y + 1)).toBe(tile.paper)
    expect(colorsOf(canvas).has(tile.ink)).toBe(true)
    // With no language the screen is the plain one.
    expect(colorAt(paintScene(scene('writing'), 0), MONITOR.x + 1, MONITOR.y + 1)).toBe(ROOM.screen)
  })

  test('each language has its own tile', () => {
    const papers = new Set<string>()
    for (const [language, tile] of Object.entries(LANGUAGE_TILE)) {
      const canvas = paintScene(scene('writing', [language as Badge]), 0)
      expect(colorAt(canvas, MONITOR.x + 1, MONITOR.y + 1), language).toBe(tile.paper)
      papers.add(sceneSvg(scene('writing', [language as Badge])))
    }
    expect(papers.size).toBe(Object.keys(LANGUAGE_TILE).length)
  })

  test('a query shows the database above the monitor, beside the language on it', () => {
    for (const [database, glyph] of Object.entries(DATABASE_GLYPH)) {
      const canvas = paintScene(scene('querying', ['sql', database as Badge]), 0)
      glyph.rows.forEach((row, y) => {
        for (let x = 0; x < row.length; x++) expect(colorAt(canvas, DATABASE_AT.x + x, DATABASE_AT.y + y), database).toBe(row[x] === '#' ? glyph.ink : ROOM.wall)
      })
      expect(colorAt(canvas, MONITOR.x + 1, MONITOR.y + 1), database).toBe(LANGUAGE_TILE.sql.paper)
    }
    // No database: the wall above the monitor is bare.
    const bare = paintScene(scene('querying', ['sql']), 0)
    for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) expect(colorAt(bare, DATABASE_AT.x + x, DATABASE_AT.y + y)).toBe(ROOM.wall)
  })

  test('thinking sends puffs up toward the bubble', () => {
    expect(colorsOf(paintScene(scene('thinking', [], true), 0)).has(ROOM.dots)).toBe(true)
    expect(colorsOf(paintScene(scene('thinking', [], false), 0)).has(ROOM.dots)).toBe(false)
  })

  test('the hands move while it types, and rest while it reads', () => {
    const hands = (activity: Activity, frame: 0 | 1): string => {
      const canvas = paintScene(scene(activity), frame)
      let out = ''
      for (let y = 15; y < 22; y++) for (let x = PERSON.x; x < PERSON.x + PERSON.width; x++) out += colorAt(canvas, x, y)

      return out
    }
    expect(hands('writing', 0)).not.toBe(hands('writing', 1))
    expect(hands('reading', 0)).toBe(hands('reading', 1))
  })
})

describe('the picture as SVG', () => {
  test('it is one small self-contained image, sized for the pane', () => {
    for (const activity of ACTIVITIES) {
      const markup = sceneSvg(scene(activity, ['python', 'snowflake'], activity === 'thinking'))
      expect(markup.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" width="${ART.width * SVG_SCALE}" height="${ART.height * SVG_SCALE}" viewBox="0 0 ${ART.width} ${ART.height}"`), activity).toBe(true)
      expect(markup.length < 20_000, `${activity}: ${markup.length}`).toBe(true)
      // Nothing in it runs, loads or links anywhere.
      expect(/<script|href|url\(|<image|<foreignObject|on[a-z]+=/i.test(markup), activity).toBe(false)
    }
  })

  test('two frames take turns, and stand still for a person who asked for less motion', () => {
    const markup = sceneSvg(scene('writing', ['python']))
    expect(markup.match(/<animate /g)).toHaveLength(1)
    expect(markup.includes('calcMode="discrete" repeatCount="indefinite"')).toBe(true)
    expect(markup.includes('@media (prefers-reduced-motion:reduce){.b{display:none}}')).toBe(true)
    expect(markup.includes('<g class="b" opacity="0">')).toBe(true)
  })

  test('a pose of one frame has no animation at all', () => {
    // Waiting waves; a scene whose two frames are the same pixel for pixel would not.
    const still = ACTIVITIES.filter(activity => !sceneSvg(scene(activity)).includes('<animate '))
    for (const activity of still) expect(paintScene(scene(activity), 0).px).toEqual(paintScene(scene(activity), 1).px)
  })

  test('the same scene is drawn once', () => {
    expect(sceneSvg(scene('reading'))).toBe(sceneSvg(scene('reading')))
    expect(sceneCells(scene('reading'))).toBe(sceneCells(scene('reading')))
  })

  test('the head for the row is the face alone, small and still', () => {
    for (const activity of ACTIVITIES) {
      const markup = headSvg(activity)
      expect(markup.includes(`width="${HEAD.width * HEAD.scale}" height="${HEAD.height * HEAD.scale}" viewBox="${HEAD.x} ${HEAD.y} ${HEAD.width} ${HEAD.height}"`), activity).toBe(true)
      expect(markup.includes('<animate'), activity).toBe(false)
      expect(markup.includes(ROOM.wall), activity).toBe(false)
      expect(markup.length < 4000, `${activity}: ${markup.length}`).toBe(true)
    }
    expect(headSvg('done')).not.toBe(headSvg('oops'))
  })

  test('the description says what shows, in words', () => {
    expect(sceneAlt({ label: 'Writing Python for Snowflake: load.py', badges: ['python', 'snowflake'] })).toBe(
      'The companion at its desk. Writing Python for Snowflake: load.py. On its screen: Python and Snowflake.',
    )
    expect(sceneAlt({ label: 'Thinking', badges: [] })).toBe('The companion at its desk. Thinking.')
  })
})

describe("a session's look", () => {
  test('the same id gives the same look, and no id gives the companion as first drawn', () => {
    expect(lookOf('abc')).toEqual(lookOf('abc'))
    expect(lookOf(undefined)).toBe(DEFAULT_LOOK)
    expect(lookOf('')).toBe(DEFAULT_LOOK)
    expect(DEFAULT_LOOK.colors).toEqual({ h: PALETTE.h, H: PALETTE.H, c: PALETTE.c, C: PALETTE.C, p: PALETTE.p, s: PALETTE.s, S: PALETTE.S, b: PALETTE.b })
    expect(sceneSvg(scene('idle'), DEFAULT_LOOK)).toBe(sceneSvg(scene('idle')))
  })

  // session-pulse/hooks/avatar.test.ts pins the same value: a change to look.ts in one mod alone fails one of the two.
  test('one id, written out: the look session-pulse draws for it too', () => {
    expect(lookOf('0199f2c4-7b1e-7c3a-9d2f-000000000001')).toEqual({ key: '5.6.5.0', colors: { h: '#5a5f6e', H: '#9aa1b3', c: '#4fb8b8', C: '#338a8a', p: '#f4f4f5', s: '#eab890', S: '#c98e69', b: '#e79a8a' } })
  })

  test('ids spread over the looks: a hundred sessions wear at least ninety', () => {
    const keys = new Set(Array.from({ length: 100 }, (_, at) => lookOf(`0199f2c4-7b1e-7c3a-9d2f-${String(at).padStart(12, '0')}`).key))
    expect(LOOKS).toBe(1536)
    expect(keys.size >= 90, String(keys.size)).toBe(true)
  })

  test('a look changes only the hair, the hoodie, the headphones and the skin, in every color it names', () => {
    const look = lookOf('some-session')
    for (const [letter, color] of Object.entries(look.colors)) {
      expect('hHcCpsSb'.includes(letter), letter).toBe(true)
      expect(/^#[0-9a-f]{6}$/.test(color), color).toBe(true)
    }
    const other = ['a', 'b', 'c', 'd'].map(lookOf).find(one => one.colors.c !== DEFAULT_LOOK.colors.c)
    expect(other).toBeDefined()
    if (other === undefined) return
    const worn = colorsOf(paintScene(scene('idle'), 0, other))
    expect(worn.has(other.colors.c ?? '')).toBe(true)
    expect(worn.has(PALETTE.c ?? '')).toBe(false)
    // The room and the monitor are the same for everyone.
    expect(worn.has(ROOM.wall)).toBe(true)
    expect(headSvg('idle', other)).not.toBe(headSvg('idle'))
    expect(sceneCells(scene('idle'), other)).not.toBe(sceneCells(scene('idle')))
  })
})

describe('the picture as terminal cells', () => {
  test('a cell is one art pixel across and two down', () => {
    const frame = sceneCells(scene('writing', ['python']))
    expect([frame.columns, frame.rows]).toEqual([ART.width, ART.height / 2])
    expect(frame.columns).toBe(PICTURE_COLUMNS)
    const cells = decode(frame.cells)
    expect(cells).toHaveLength(frame.columns * frame.rows)
    // Only half blocks and spaces: no text is drawn into the picture.
    for (const [glyph] of cells) expect(glyph === 0x2580 || glyph === 0x20).toBe(true)
  })
})

describe('the pane layout', () => {
  test('a wide pane puts the bubble beside the picture; a narrow one puts it below', () => {
    expect(paneLayout(100)).toEqual({ isBeside: true, bubbleColumns: 56, bubbleLines: 10 })
    expect(paneLayout(200)).toEqual({ isBeside: true, bubbleColumns: 72, bubbleLines: 10 })
    expect(paneLayout(68)).toEqual({ isBeside: true, bubbleColumns: 24, bubbleLines: 10 })
    expect(paneLayout(67)).toEqual({ isBeside: false, bubbleColumns: 63, bubbleLines: 6 })
    expect(paneLayout(40)).toEqual({ isBeside: false, bubbleColumns: 36, bubbleLines: 6 })
    expect(paneLayout(0)).toEqual({ isBeside: false, bubbleColumns: 8, bubbleLines: 6 })
  })

  test('the bubble shows the thinking while it is thought, and as the last thought after', () => {
    const layout = paneLayout(100)
    const options = { layout, seconds: 0, isHidden: false }
    expect(bubbleOf({ isThinking: true }, 'The totals look off.', options)).toEqual({ title: 'Thinking', lines: ['The totals look off.'] })
    expect(bubbleOf({ isThinking: false }, 'The totals look off.', options)).toEqual({ title: 'Last thought', lines: ['The totals look off.'] })
    expect(bubbleOf({ isThinking: false }, '', options)).toBeUndefined()
  })

  test('with no thinking text the bubble says so, and counts the seconds', () => {
    const layout = paneLayout(100)
    expect(bubbleOf({ isThinking: true }, '', { layout, seconds: 0, isHidden: false })).toEqual({ title: 'Thinking', lines: ['…'] })
    expect(bubbleOf({ isThinking: true }, '', { layout, seconds: 7, isHidden: false })).toEqual({ title: 'Thinking · 7s', lines: ['…'] })
  })

  test('hidden thoughts never reach the bubble, whatever the state holds', () => {
    const layout = paneLayout(100)
    expect(bubbleOf({ isThinking: true }, 'a secret plan', { layout, seconds: 3, isHidden: true })).toEqual({ title: 'Thinking · 3s', lines: ['(thoughts hidden)'] })
    expect(bubbleOf({ isThinking: false }, 'a secret plan', { layout, seconds: 0, isHidden: true })).toBeUndefined()
  })

  test('a long thought keeps its last lines, each within the bubble', () => {
    const layout = paneLayout(70)
    const long = Array.from({ length: 40 }, (_, i) => `Step ${i}: compare the regional totals against last month.`).join(' ')
    const bubble = bubbleOf({ isThinking: true }, long, { layout, seconds: 0, isHidden: false })
    expect(bubble?.lines).toHaveLength(layout.bubbleLines)
    for (const line of bubble?.lines ?? []) expect(line.length <= layout.bubbleColumns).toBe(true)
    expect(bubble?.lines[0]?.startsWith('…')).toBe(true)
    expect(bubble?.lines.at(-1)?.endsWith('last month.')).toBe(true)
  })

  test('the legend names the badges', () => {
    expect(legendOf(['python', 'snowflake'])).toBe('Python · Snowflake')
    expect(legendOf([])).toBe('')
  })
})

describe('a job on screen', () => {
  const at = 1_000_000
  const job = (over: Partial<Job> = {}): Job => ({
    id: 'bg1',
    name: 'Build the weekly sales pipeline',
    update: '',
    since: at,
    estimate: { status: 'guess', minutes: 25, rationale: 'A weekly load of this size is usually about half an hour.', at },
    ...over,
  })

  test('the age, the time left and the kill deadline', () => {
    expect(ageOf(at, at + 14_000)).toBe('14s')
    expect(ageOf(at, at + 2 * 60_000)).toBe('2m')
    expect(ageOf(at, at + 60 * 60_000)).toBe('1h')
    expect(ageOf(at, at + 65 * 60_000)).toBe('1h 5m')
    expect(leftOf(job(), at)).toBe('about 25m left')
    expect(leftOf(job(), at + 10 * 60_000)).toBe('about 15m left')
    expect(leftOf(job(), at + 25 * 60_000)).toBe('past the estimate')
    expect(leftOf(job({ estimate: { status: 'asking' } }), at)).toBe('estimating…')
    expect(leftOf(job({ estimate: { status: 'none' } }), at)).toBe('no estimate')
    const running = job({ stopAt: at + 30 * 60_000 })
    expect(jobLines(running, at)).toEqual([
      'Build the weekly sales pipeline',
      'running 0s',
      'about 25m left',
      'A weekly load of this size is usually about half an hour.',
      'stops by 30m',
    ])
    expect(jobLines({ ...running, update: 'Loaded 3 of 12 tables' }, at + 14 * 60_000)).toEqual([
      'Build the weekly sales pipeline',
      'Loaded 3 of 12 tables',
      'running 14m',
      'about 11m left',
      'A weekly load of this size is usually about half an hour.',
      'stops by 16m',
    ])
  })

  test('the row names one job, and says how many when there are more', () => {
    const one = job()
    const two = job({ id: 'bg2', name: 'nightly load' })
    expect(jobSentence([one], at)).toBe('Build the weekly sales pipeline · about 25m left')
    expect(jobSentence([one, two], at)).toBe('2 running · Build the weekly sales pipeline, nightly load')
    expect(jobExtra([one], at, 'Thinking')).toBe('Build the weekly sales pipeline · about 25m left')
    expect(jobExtra([one], at, jobSentence([one], at) ?? '')).toBeUndefined()
    expect(jobExtra([one, two], at, 'Thinking')).toBe('2 still running')
    expect(jobBlocks([one, two], at).more).toBe(0)
    const many = Array.from({ length: 9 }, (_, i) => job({ id: `j${i}`, name: `Job ${i + 1}` }))
    const listed = jobBlocks(many, at)
    expect(listed.blocks).toHaveLength(8)
    expect(listed.blocks[0]?.lines[0]).toBe('Job 1')
    expect(listed.more).toBe(1)
  })
})
