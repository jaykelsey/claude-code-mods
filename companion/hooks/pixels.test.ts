// The tests of what was copied from agent-radar's pixels.ts, copied with it.

import { describe, expect, test } from 'claude-code/testing'

import { base64, blend, cellChar, colorAt, createCanvas, drawSprite, escapeXml, fillRect, setPixel, svgPaths, toCells } from './pixels'

/** Decodes Raster cells back to `[codePoint, fg, bg]` triplets. */
export function decode(cells: string): number[][] {
  const bytes = Uint8Array.from(atob(cells), ch => ch.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  const out: number[][] = []
  for (let at = 0; at + 12 <= bytes.length; at += 12) {
    out.push([view.getUint32(at, true), view.getUint32(at + 4, true), view.getUint32(at + 8, true)])
  }

  return out
}

describe('pixels', () => {
  test('base64 matches the standard', () => {
    const enc = (text: string): string => base64(new TextEncoder().encode(text))
    expect(enc('')).toBe('')
    expect(enc('f')).toBe('Zg==')
    expect(enc('fo')).toBe('Zm8=')
    expect(enc('foo')).toBe('Zm9v')
    expect(enc('foobar')).toBe('Zm9vYmFy')
    expect(base64(Uint8Array.of(0xff, 0xfe, 0xfd, 0xfc))).toBe('//79/A==')
  })

  test('two pixels make one cell: an upper half block, or a space when they match', () => {
    const canvas = createCanvas(2, 2)
    fillRect(canvas, 0, 0, 1, 1, '#ff0000')
    fillRect(canvas, 0, 1, 1, 1, '#0000ff')
    fillRect(canvas, 1, 0, 1, 2, '#00ff00')
    const frame = toCells(canvas)
    expect(frame).toMatchObject({ columns: 2, rows: 1 })
    expect(decode(frame.cells)).toEqual([
      [0x2580, 0xff0000, 0x0000ff],
      [0x20, 0x00ff00, 0x00ff00],
    ])
  })

  test('an odd height pads the last row with the background', () => {
    const canvas = createCanvas(1, 1, '#123456')
    expect(decode(toCells(canvas, [], '#000000').cells)).toEqual([[0x2580, 0x123456, 0x000000]])
  })

  test('overlays write text on the cell background, and only safe glyphs', () => {
    const canvas = createCanvas(4, 2, '#101010')
    const cells = decode(toCells(canvas, [{ col: 1, row: 0, text: 'a…界', fg: '#ffffff' }]).cells)
    expect(cells[1]).toEqual(['a'.codePointAt(0), 0xffffff, 0x101010])
    expect(cells[2]?.[0]).toBe(0x2026)
    expect(cells[3]?.[0]).toBe(0x3f)
    expect(cellChar('✓')).toBe(0x2713)
    expect(cellChar('\u0007')).toBe(0x3f)
  })

  test('svg paths merge a row of one color into one run', () => {
    const canvas = createCanvas(4, 1)
    fillRect(canvas, 0, 0, 3, 1, '#abcdef')
    expect(svgPaths(canvas)).toBe('<path fill="#abcdef" d="M0 0h3v1H0z"/>')
  })

  test('blend mixes two colors', () => {
    expect(blend('#000000', '#ffffff', 0.5)).toBe('#808080')
    expect(blend('#123456', '#ffffff', 0)).toBe('#123456')
    expect(blend('red', '#ffffff', 0.5)).toBe('red')
  })

  test('a sprite draws its named colors and leaves the rest alone; nothing is drawn off the canvas', () => {
    const canvas = createCanvas(3, 2, '#000001')
    drawSprite(canvas, 1, 0, ['a.', '?b', 'aa'], { a: '#0000aa', b: '#0000bb' })
    expect(colorAt(canvas, 1, 0)).toBe('#0000aa')
    expect(colorAt(canvas, 2, 0)).toBe('#000001')
    expect(colorAt(canvas, 1, 1)).toBe('#000001')
    expect(colorAt(canvas, 2, 1)).toBe('#0000bb')
    setPixel(canvas, 9, 9, '#ffffff')
    expect(colorAt(canvas, 9, 9)).toBe('')
  })

  test('text is made safe for SVG markup', () => {
    expect(escapeXml(`<a href="x">Tom & 'Jerry'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/a&gt;')
  })
})
