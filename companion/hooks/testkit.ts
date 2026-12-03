// What the tests stand the mod on: an engine that answers each event the mod hooks and each call
// it makes, and short ways to raise the session's events.

import type { Engine } from 'claude-code/testing'
import type { On, RenderElement, TurnStepChunk } from 'claude-code'

export const T0 = Date.parse('2026-12-01T12:00:00Z')

export const BAND = {
  hasSurvey: false,
  isWorking: false,
  maxRows: 6,
  bodyColumns: 110,
  scroll: { offset: 0, bodyRows: 5 },
  view: {},
} as const

export const PANE_PROPS = {
  title: 'Companion',
  isFocused: false,
  bodyColumns: 100,
  placement: 'dock',
  scroll: { offset: 0, bodyRows: 30 },
  view: {},
} as const

export type Surface = 'terminal' | 'desktop' | 'vscode'
export const SURFACES: readonly Surface[] = ['terminal', 'desktop', 'vscode']

/** One thing the model's stream does: a chunk it sends, or something that happens between two chunks. */
export type Beat = TurnStepChunk | (() => Promise<void> | void)

/**
 * The clock beneath the mod, moved by hand, with its timers in view.
 *
 * The kit's mock clock is not used. Its `advance` returns once the engine is quiet, and between two
 * chunks of a model stream (where these tests move the time) the engine is not quiet until the
 * stream ends, which waits for the test. A cancelled timer cannot be told from a live one here;
 * fired, it runs nothing.
 */
export type Clock = {
  now: () => number
  /** Moves the time on, firing each timer that comes due on the way, in order. */
  advance: (ms: number) => Promise<void>
  /** Waits until the mod has nothing more to do at this time. */
  settle: () => Promise<void>
  /** Every timer set and not fired yet, cancelled ones included. */
  waiting: () => number
  /** Fires every timer still waiting, whatever its time, and reports how many of them the mod answered. */
  fireAll: () => Promise<number>
}

function handClock($: Engine, on: On): Clock {
  let now = T0
  /** Calls the mod made on the clock: each pass of its begins with one. */
  let calls = 0
  let alarms: { due: number; ring: () => void }[] = []
  on('clock.now', () => {
    calls++

    return { value: now } as never
  })
  on(
    'clock.after',
    (_$, e) =>
      new Promise(resolve => {
        alarms.push({ due: now + e.ms, ring: () => resolve({ value: undefined } as never) })
      }),
  )
  // A round trip through the mod that asks nothing of the engine: what the mod had to do before it, it has begun.
  const turn = async (): Promise<void> => {
    await $.command.run({ command: 'companion', args: 'settle', origin: { kind: 'composer' } } as never)
  }
  const settle = async (): Promise<void> => {
    let seen: number
    do {
      seen = calls
      for (let i = 0; i < 12; i++) await turn()
    } while (calls !== seen)
  }
  const ringNext = async (until: number): Promise<boolean> => {
    const next = alarms.filter(alarm => alarm.due <= until).sort((a, b) => a.due - b.due)[0]
    if (next === undefined) return false
    alarms = alarms.filter(alarm => alarm !== next)
    now = Math.max(now, next.due)
    next.ring()
    await settle()

    return true
  }

  return {
    now: () => now,
    advance: async ms => {
      const until = now + ms
      await settle()
      while (await ringNext(until)) void 0
      now = until
      await settle()
    },
    settle,
    waiting: () => alarms.length,
    fireAll: async () => {
      await settle()
      const before = calls
      const all = alarms
      alarms = []
      for (const alarm of all) alarm.ring()
      await settle()

      return calls - before
    },
  }
}

export type World = {
  clock: Clock
  /** The permission verdict the engine reaches for every call. */
  verdict: 'allow' | 'ask'
  /** What the person answers an ask, and what runs while it is open. */
  answer: 'allow' | 'deny'
  whileAsked: (() => Promise<void>) | undefined
  /** Runs inside the engine's tool call, once it is allowed. */
  inTool: (() => Promise<void>) | undefined
  /** What the tool answers. */
  result: Record<string, unknown>
  /** What the model's next step streams. */
  stream: Beat[]
  /** Every pane the mod asked to open. */
  opened: string[]
  /** Every command the mod registered. */
  commands: string[]
  /** Whether a pane finds room. */
  hasRoom: boolean
  /** Every value the mod wrote to the session's state, in order. */
  writes: { key: string; value: unknown }[]
}

/** The engine beneath the mod. */
export function engine($: Engine, on: On): World {
  const clock = handClock($, on)
  const world: World = {
    clock,
    verdict: 'allow',
    answer: 'deny',
    whileAsked: undefined,
    inTool: undefined,
    result: { result: 'ok' },
    stream: [],
    opened: [],
    commands: [],
    hasRoom: true,
    writes: [],
  }
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_$, e) => ({ text: e.answer }))
  on('turn.step', async function* (_$, e) {
    for (const beat of world.stream) if (typeof beat !== 'function') yield beat

    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null }
  })
  on('tool.check', () => ({ decision: world.verdict }))
  on('classic.PermissionRequest', async () => {
    if (world.whileAsked) await world.whileAsked()

    return { decision: { behavior: world.answer } } as never
  })
  on('tool.call', async () => {
    if (world.inTool) await world.inTool()

    return world.result as never
  })
  on('command.register', (_$, e) => {
    world.commands.push(e.name)

    return { value: { command: e.name } }
  })
  on('ui.open', (_$, e) => {
    world.opened.push(e.id)

    return { value: world.hasRoom ? { isPlaced: true } : { isPlaced: false, reason: 'no room' } } as never
  })
  // The kit keeps the state itself; this only looks at what goes into it.
  on('state.set' as never, ((_$: unknown, e: { key: string; value: unknown }, next: (e: unknown) => unknown) => {
    world.writes.push({ key: e.key, value: e.value })

    return next(e)
  }) as never)
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Text } = $.ui.resolve(e)

    return h(Text, null, 'ENGINE BAND') as RenderElement
  })
  on('ui.render', { component: 'UserMessage' }, ($, e) => {
    const { Text } = $.ui.resolve(e)

    return h(Text, null, 'ROW') as RenderElement
  })

  return world
}

export const startSession = ($: Engine, fields: Record<string, unknown> = {}) =>
  $.session.start({ cwd: '/work', surface: 'desktop', isInteractive: true, ...fields } as never)

export const startTurn = ($: Engine, agentId?: string) => $.turn.start({ text: '', turnId: agentId === undefined ? 't1' : `t-${agentId}`, ...(agentId ? { agentId } : {}) } as never)

export const endTurn = ($: Engine, fields: Record<string, unknown> = {}) =>
  $.turn.complete({ answer: 'x', durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer', ...fields } as never)

let calls = 0

export const callTool = ($: Engine, tool: string, input: Record<string, unknown> = {}, agentId?: string) =>
  $.tool.call({ tool, tool_use_id: `u${++calls}`, ...input, ...(agentId ? { agentId } : {}) } as never)

/**
 * One model request of the main loop (or of a subagent). The chunks in `stream` are what the model
 * sends; a function between two of them runs once the chunk before it has come out the far end.
 */
export async function step($: Engine, world: World, stream: Beat[], agentId?: string): Promise<TurnStepChunk[]> {
  world.stream = stream.filter(beat => typeof beat !== 'function')
  const out: TurnStepChunk[] = []
  let at = 0
  const between = async (): Promise<void> => {
    for (; at < stream.length; at++) {
      const beat = stream[at]
      if (typeof beat !== 'function') break
      await beat()
    }
  }
  const run = $.turn.step({ turnId: 't1', index: 0, model: 'claude-sonnet-5-5', messageCount: 1, ...(agentId ? { agentId } : {}) } as never)
  for await (const chunk of run) {
    out.push(chunk)
    at++
    await between()
  }

  return out
}

export const thinking = (text: string): TurnStepChunk => ({ kind: 'thinking', index: 0, text }) as TurnStepChunk
export const answer = (text: string): TurnStepChunk => ({ kind: 'text', index: 1, text }) as TurnStepChunk
export const toolStart = (name: string, index = 2): TurnStepChunk => ({ kind: 'tool', index, id: `s${index}`, name }) as TurnStepChunk
export const toolInput = (json: string, index = 2): TurnStepChunk => ({ kind: 'input', index, json }) as TurnStepChunk

/** The mod's row above the prompt as it shows now: the face, the sentence, and every text it holds. */
export async function bandOf($: Engine, surface: Surface = 'terminal', props: object = BAND): Promise<{ face: string; label: string; texts: string[] }> {
  const ui = await $.ui.mount({ plugin: 'companion', surface, component: 'AbovePrompt', props } as never)
  const texts = (await ui.findAll({ type: 'Text' })).map(node => node.text ?? '')
  await ui.unmount()
  const mine = texts.filter(text => text !== 'ENGINE BAND')

  return { face: mine[0] ?? '', label: mine[1] ?? '', texts: mine }
}

/** The sentence the row shows now. */
export const labelOf = async ($: Engine): Promise<string> => (await bandOf($)).label

/**
 * The row kept on screen, for reading its sentence between two chunks of a stream: there the kit
 * waits before every look for the mod to go quiet, and longer for a new mount than for one it has.
 */
export async function watchBand($: Engine): Promise<{ label: () => Promise<string>; close: () => Promise<void> }> {
  const ui = await $.ui.mount({ plugin: 'companion', surface: 'terminal', component: 'AbovePrompt', props: BAND } as never)

  return {
    label: async () => (await ui.findAll({ type: 'Text' })).map(node => node.text ?? '').filter(text => text !== 'ENGINE BAND')[1] ?? '',
    close: () => ui.unmount(),
  }
}

/** The pane as it shows now. */
export const mountPane = ($: Engine, surface: Surface = 'desktop', props: object = PANE_PROPS) =>
  $.ui.mount({ plugin: 'companion', surface, component: 'Pane', requestId: 'companion', props } as never)

/** Every text the pane holds, top to bottom. */
export async function paneTexts($: Engine, surface: Surface = 'desktop', props: object = PANE_PROPS): Promise<string[]> {
  const ui = await mountPane($, surface, props)
  const texts = (await ui.findAll({ type: 'Text' })).map(node => node.text ?? '')
  await ui.unmount()

  return texts
}

/** Everything the mod wrote to the state, as one text to search. */
export const written = (world: World): string => JSON.stringify(world.writes)
