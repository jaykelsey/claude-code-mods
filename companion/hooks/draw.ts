// What the companion draws, from what it shows. Pure code: no `$`.

import type { Activity } from '../types'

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
