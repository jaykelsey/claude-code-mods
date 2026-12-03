// A session's look: the colours its companion wears, picked from the session id. The same id gives
// the same look everywhere, so the companion in a session and that session's avatar on
// session-pulse's board are one character. Pure code: no `$`.
//
// session-pulse/hooks/look.ts is a copy of this file. A change belongs in both, or the board's
// avatars stop matching the companions.

/** Colours by the letters the sprites use: h H hair, c C hoodie, p headphone cups, s S skin, b blush. */
export type Look = { readonly key: string; readonly colors: Readonly<Record<string, string>> }

/** Hair and its lit strand. */
const HAIR: readonly (readonly [string, string])[] = [
  ['#2f2a4f', '#4d4780'],
  ['#3b2416', '#6b4226'],
  ['#111318', '#2c313c'],
  ['#7a3b1d', '#b5622f'],
  ['#c9a13b', '#ecd078'],
  ['#5a5f6e', '#9aa1b3'],
  ['#7a2f4f', '#b8507c'],
  ['#1f4d4a', '#34807a'],
]
/** Hoodie and its shade. */
const HOODIE: readonly (readonly [string, string])[] = [
  ['#d97757', '#b25a3f'],
  ['#4f8fd9', '#356bab'],
  ['#5fae6b', '#3f8249'],
  ['#9a6fd9', '#7450ab'],
  ['#d9b84f', '#a88a2f'],
  ['#d95f8a', '#ab4067'],
  ['#4fb8b8', '#338a8a'],
  ['#8a93a8', '#646c80'],
]
const CUPS: readonly string[] = ['#49c5b6', '#ffd866', '#ff7b86', '#82c4ff', '#c4b5fd', '#f4f4f5']
/** Skin, its shade and the blush. */
const SKIN: readonly (readonly [string, string, string])[] = [
  ['#eab890', '#c98e69', '#e79a8a'],
  ['#f6d3b8', '#dba988', '#f0a898'],
  ['#c68e63', '#a06c45', '#c47a66'],
  ['#8d5a3b', '#6b4028', '#a0604e'],
]

/** How many looks there are. */
export const LOOKS = HAIR.length * HOODIE.length * CUPS.length * SKIN.length

function make(hair: number, hoodie: number, cups: number, skin: number): Look {
  const [h, H] = HAIR[hair] ?? HAIR[0]!
  const [c, C] = HOODIE[hoodie] ?? HOODIE[0]!
  const p = CUPS[cups] ?? CUPS[0]!
  const [s, S, b] = SKIN[skin] ?? SKIN[0]!
  return { key: `${hair}.${hoodie}.${cups}.${skin}`, colors: { h, H, c, C, p, s, S, b } }
}

/** The companion as first drawn, for when no session id is known. */
export const DEFAULT_LOOK: Look = make(0, 0, 0, 0)

/** FNV-1a over the id's UTF-16 units, as an unsigned 32-bit number. */
export function hashOf(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  // The low bits of FNV change least between ids that differ only at the end: fold the high half in.
  return (hash ^ (hash >>> 15)) >>> 0
}

/** The look of a session. No id, or an empty one: the default. */
export function lookOf(sessionId: string | undefined): Look {
  if (sessionId === undefined || sessionId === '') return DEFAULT_LOOK
  const hash = hashOf(sessionId)
  return make((hash >>> 8) % HAIR.length, hash % HOODIE.length, (hash >>> 16) % CUPS.length, (hash >>> 24) % SKIN.length)
}
