import { describe, expect, test } from 'claude-code/testing'

import type { PulseState } from '../types'
import { HEAD, MINI, avatarAlt, avatarCells, avatarColors, avatarSvg, paintHead } from './avatar'
import { DEFAULT_LOOK, LOOKS, hashOf, lookOf } from './look'
import { colorAt } from './pixels'

/** One id's look, written out. companion/hooks/art.test.ts pins the same value. */
const PINNED = { key: '5.6.5.0', colors: { h: '#5a5f6e', H: '#9aa1b3', c: '#4fb8b8', C: '#338a8a', p: '#f4f4f5', s: '#eab890', S: '#c98e69', b: '#e79a8a' } }

const STATES: readonly PulseState[] = ['needs', 'working', 'failed', 'ready', 'idle', 'offline']

describe("a session's look", () => {
  test('the same id gives the same look; no id gives the companion as first drawn', () => {
    expect(lookOf('abc')).toEqual(lookOf('abc'))
    expect(lookOf(undefined)).toBe(DEFAULT_LOOK)
    expect(lookOf('')).toBe(DEFAULT_LOOK)
  })

  // The companion mod has the same lines in its own tests: a change to look.ts in one mod alone fails one of the two.
  test('the looks are the ones the companion mod wears', () => {
    expect(LOOKS).toBe(1536)
    expect(hashOf('session-pulse')).toBe(hashOf('session-pulse'))
    expect(DEFAULT_LOOK).toEqual({ key: '0.0.0.0', colors: { h: '#2f2a4f', H: '#4d4780', c: '#d97757', C: '#b25a3f', p: '#49c5b6', s: '#eab890', S: '#c98e69', b: '#e79a8a' } })
    expect(lookOf('0199f2c4-7b1e-7c3a-9d2f-000000000001')).toEqual(PINNED)
  })

  test('ids spread over the looks: a hundred sessions wear at least ninety', () => {
    const keys = new Set(Array.from({ length: 100 }, (_, at) => lookOf(`0199f2c4-7b1e-7c3a-9d2f-${String(at).padStart(12, '0')}`).key))
    expect(keys.size >= 90, String(keys.size)).toBe(true)
  })
})

describe('the avatar', () => {
  test('the head wears the look of its session id, with a face for each state', () => {
    const seen = new Set<string>()
    for (const state of STATES) {
      const canvas = paintHead('p1', state)
      expect([canvas.width, canvas.height]).toEqual([HEAD.width, HEAD.height])
      seen.add(canvas.px.join())
      // Hair at the crown and skin at the brow, in this session's colours.
      expect(colorAt(canvas, 8, 1)).toBe(avatarColors('p1', state).h ?? '')
      expect(colorAt(canvas, 8, 4)).toBe(avatarColors('p1', state).s ?? '')
    }
    // Idle and waiting share the companion's resting face; the others differ.
    expect(seen.size).toBe(5)
    expect(avatarColors('p1', 'working').h).toBe(lookOf('p1').colors.h ?? '')
  })

  test('an offline session is greyed, in every colour', () => {
    const on = avatarColors('p1', 'idle')
    const off = avatarColors('p1', 'offline')
    for (const letter of Object.keys(on)) expect(off[letter], letter).not.toBe(on[letter])
  })

  test('as SVG: one small still image on no background, at one or two screen pixels to the art pixel', () => {
    for (const scale of [1, 2] as const) {
      const markup = avatarSvg('p1', 'ready', scale)
      expect(markup.includes(`width="${HEAD.width * scale}" height="${HEAD.height * scale}" viewBox="0 0 ${HEAD.width} ${HEAD.height}"`)).toBe(true)
      expect(markup.includes('<animate')).toBe(false)
      expect(markup.length < 4000, String(markup.length)).toBe(true)
    }
    expect(avatarSvg('p1', 'ready', 2)).toBe(avatarSvg('p1', 'ready', 2))
    expect(avatarSvg('p1', 'ready', 2)).not.toBe(avatarSvg('p1', 'failed', 2))
  })

  test('as terminal cells: eight columns, and as many rows as the session has lines, up to three', () => {
    for (const lines of [1, 2, 3]) expect(avatarCells('p1', 'working', lines)).toMatchObject({ columns: MINI.width, rows: lines })
    expect(avatarCells('p1', 'working', 7).rows).toBe(3)
    expect(avatarCells('p1', 'working', 0).rows).toBe(1)
    expect(avatarCells('p1', 'working', 3)).toBe(avatarCells('p1', 'needs', 3))
    expect(avatarCells('p1', 'working', 3).cells).not.toBe(avatarCells('p1', 'offline', 3).cells)
  })

  test('two sessions with different looks get different avatars', () => {
    const other = ['a', 'b', 'c', 'd', 'e'].find(id => lookOf(id).key !== lookOf('p1').key) ?? ''
    expect(other).not.toBe('')
    expect(avatarSvg(other, 'idle', 2)).not.toBe(avatarSvg('p1', 'idle', 2))
    expect(avatarCells(other, 'idle', 3).cells).not.toBe(avatarCells('p1', 'idle', 3).cells)
  })

  test('the description names the session', () => {
    expect(avatarAlt('Docs site')).toBe("Docs site's companion")
  })
})
