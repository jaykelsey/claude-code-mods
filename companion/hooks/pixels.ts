// A small pixel canvas and its two encodings: terminal `Raster` cells (two pixels per cell, drawn as
// upper half blocks) and SVG paths (one path per color). Pure code: no `$`, so the tests reach it.
//
// Copied from agent-radar's hooks/pixels.ts, without what this mod does not draw with (the PNG
// encoder, upscale, shiftHue). A fix to what is here belongs in both.

/** A grid of palette indexes, row-major. Index 0 is "nothing drawn here". */
export type Canvas = {
  readonly width: number
  readonly height: number
  readonly px: Uint16Array
  readonly palette: string[]
  readonly lookup: Map<string, number>
}

/** What `Raster` takes: `columns * rows` cells packed per `RasterProps`. */
export type RasterFrame = { columns: number; rows: number; cells: string }

/** Text written over the cells after the pixels: name tags and speech bubbles. */
export type Overlay = { col: number; row: number; text: string; fg: string; bg?: string }

/** `0x01000000`: the terminal's own default color, per `RasterProps`. */
const DEFAULT_COLOR = 0x01000000
const UPPER_HALF = 0x2580
const SPACE = 0x20
/** What a `Uint16Array` of palette indexes can name. */
const MAX_COLORS = 65535

export function createCanvas(width: number, height: number, background?: string): Canvas {
  const canvas: Canvas = {
    width,
    height,
    px: new Uint16Array(Math.max(0, width * height)),
    palette: [''],
    lookup: new Map(),
  }
  if (background !== undefined) fillRect(canvas, 0, 0, width, height, background)
  return canvas
}

/** The palette index of a color, added on first use. A full palette reuses its last color. */
export function colorIndex(canvas: Canvas, color: string): number {
  const known = canvas.lookup.get(color)
  if (known !== undefined) return known
  if (canvas.palette.length >= MAX_COLORS) return canvas.palette.length - 1
  canvas.palette.push(color)
  const index = canvas.palette.length - 1
  canvas.lookup.set(color, index)
  return index
}

export function setPixel(canvas: Canvas, x: number, y: number, color: string): void {
  if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return
  canvas.px[y * canvas.width + x] = colorIndex(canvas, color)
}

export function fillRect(canvas: Canvas, x: number, y: number, w: number, h: number, color: string): void {
  const x0 = Math.max(0, x)
  const y0 = Math.max(0, y)
  const x1 = Math.min(canvas.width, x + w)
  const y1 = Math.min(canvas.height, y + h)
  if (x1 <= x0 || y1 <= y0) return
  const index = colorIndex(canvas, color)
  for (let row = y0; row < y1; row += 1) canvas.px.fill(index, row * canvas.width + x0, row * canvas.width + x1)
}

/**
 * Draws a template: each character names a color in `colors`; `.` and unknown characters draw
 * nothing. Rows at or below `clipY` are skipped, so a body can sit behind a desk.
 */
export function drawSprite(
  canvas: Canvas,
  x: number,
  y: number,
  rows: readonly string[],
  colors: Readonly<Record<string, string>>,
  clipY = Number.POSITIVE_INFINITY,
): void {
  rows.forEach((line, dy) => {
    if (y + dy >= clipY) return
    for (let dx = 0; dx < line.length; dx += 1) {
      const color = colors[line[dx] ?? '.']
      if (color !== undefined) setPixel(canvas, x + dx, y + dy, color)
    }
  })
}

/** The color at a pixel, or '' where nothing was drawn. */
export function colorAt(canvas: Canvas, x: number, y: number): string {
  if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return ''
  return canvas.palette[canvas.px[y * canvas.width + x] ?? 0] ?? ''
}

/** `#rrggbb` as `0x00RRGGBB`; anything else is the terminal's default color. */
export function rgbOf(color: string): number {
  const match = /^#([0-9a-f]{6})$/i.exec(color)
  return match === null ? DEFAULT_COLOR : Number.parseInt(match[1] ?? '0', 16)
}

/** Mixes `color` toward `toward` by `amount` (0 keeps it, 1 is `toward`). Both `#rrggbb`. */
export function blend(color: string, toward: string, amount: number): string {
  const a = rgbOf(color)
  const b = rgbOf(toward)
  if (a === DEFAULT_COLOR || b === DEFAULT_COLOR) return color
  const mix = (shift: number): number => {
    const from = (a >> shift) & 0xff
    const to = (b >> shift) & 0xff
    return Math.round(from + (to - from) * Math.min(1, Math.max(0, amount)))
  }
  const value = (mix(16) << 16) | (mix(8) << 8) | mix(0)
  return `#${value.toString(16).padStart(6, '0')}`
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Standard padded base64, with no dependence on what the runtime offers. */
export function base64(bytes: Uint8Array): string {
  const out: string[] = []
  const char = (n: number): string => BASE64[n & 63] ?? 'A'
  let i = 0
  for (; i + 2 < bytes.length; i += 3) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out.push(char(n >> 18) + char(n >> 12) + char(n >> 6) + char(n))
  }
  const rest = bytes.length - i
  if (rest === 1) {
    const n = (bytes[i] ?? 0) << 16
    out.push(`${char(n >> 18)}${char(n >> 12)}==`)
  } else if (rest === 2) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8)
    out.push(`${char(n >> 18)}${char(n >> 12)}${char(n >> 6)}=`)
  }
  return out.join('')
}

/** The few non-ASCII glyphs a cell may hold: one column wide in every terminal font. */
const WIDE_SAFE = new Set([0x2026, 0x2713, 0x00b7])

/** A character a Raster cell may hold: printable ASCII and a few safe symbols, else `?`. */
export function cellChar(ch: string): number {
  const point = ch.codePointAt(0) ?? SPACE
  if ((point >= 0x20 && point <= 0x7e) || WIDE_SAFE.has(point)) return point
  return 0x3f
}

/**
 * The canvas as terminal cells: each cell is two pixels, the upper one the glyph's foreground
 * and the lower one its background. Where nothing was drawn, `background` shows. Overlays are
 * then written as text, on the cell's own background unless they name one.
 */
export function toCells(canvas: Canvas, overlays: readonly Overlay[] = [], background = '#000000'): RasterFrame {
  const columns = canvas.width
  const rows = Math.ceil(canvas.height / 2)
  const view = new DataView(new ArrayBuffer(columns * rows * 12))
  const fallback = rgbOf(background)
  const colorOf = (x: number, y: number): number => {
    if (y >= canvas.height) return fallback
    const index = canvas.px[y * columns + x] ?? 0
    return index === 0 ? fallback : rgbOf(canvas.palette[index] ?? background)
  }
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < columns; col += 1) {
      const top = colorOf(col, row * 2)
      const bottom = colorOf(col, row * 2 + 1)
      const at = (row * columns + col) * 12
      view.setUint32(at, top === bottom ? SPACE : UPPER_HALF, true)
      view.setUint32(at + 4, top, true)
      view.setUint32(at + 8, bottom, true)
    }
  }
  for (const overlay of overlays) {
    if (overlay.row < 0 || overlay.row >= rows) continue
    let col = overlay.col
    for (const ch of overlay.text) {
      if (col >= 0 && col < columns) {
        const at = (overlay.row * columns + col) * 12
        const bg = overlay.bg === undefined ? view.getUint32(at + 8, true) : rgbOf(overlay.bg)
        view.setUint32(at, cellChar(ch), true)
        view.setUint32(at + 4, rgbOf(overlay.fg), true)
        view.setUint32(at + 8, bg, true)
      }
      col += 1
    }
  }
  return { columns, rows, cells: base64(new Uint8Array(view.buffer)) }
}

/** The canvas as SVG paths, one per color, each a row run `M x y h w v1 H x z`. */
export function svgPaths(canvas: Canvas): string {
  const runs = new Map<number, string[]>()
  for (let y = 0; y < canvas.height; y += 1) {
    let x = 0
    while (x < canvas.width) {
      const index = canvas.px[y * canvas.width + x] ?? 0
      if (index === 0) {
        x += 1
        continue
      }
      let end = x + 1
      while (end < canvas.width && canvas.px[y * canvas.width + end] === index) end += 1
      const list = runs.get(index) ?? []
      list.push(`M${x} ${y}h${end - x}v1H${x}z`)
      runs.set(index, list)
      x = end
    }
  }
  let out = ''
  for (const [index, list] of runs) out += `<path fill="${canvas.palette[index] ?? '#000000'}" d="${list.join('')}"/>`
  return out
}

/** Text safe inside SVG markup. */
export function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, ch =>
    ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;',
  )
}
