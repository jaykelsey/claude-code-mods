// Clawd: a pixel mascot at the right end of the band above the prompt. Its scene follows the
// session: working (by tool, under a backpack while the context is nearly full), waiting on you,
// delegating to subagents, a short reaction to a test run or a commit, a party when a turn ends
// (a slump when it breaks), then relaxing, then idle, then asleep. It wraps the band's arrangement
// (`AbovePromptList`): the other mods' rows stay on the left, never drawn over, and Clawd shows
// only on the desktop and VS Code surfaces (they draw SVG).
// It reads token counts and its own two sound files, runs no process and sends nothing out.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, ToolCallResult } from 'claude-code'

import type { Scene } from '../types'
import {
  AGENT_STALE_MS,
  HOLD_MS,
  PERSON_TOOLS,
  WAIT_DELAY_MS,
  endOf,
  isHeavyLoad,
  isPointDue,
  isUrgent,
  nextChange,
  pointOf,
  reactionOf,
  sceneFor,
  soundFor,
  toolScene,
} from './mood'
import type { Facts, Point, Reaction, ToolScene } from './mood'
import { ALT, SCENE_HEIGHT, SCENE_WIDTH, sceneSvg } from './scene'

const scene = atom({ plugin: 'clawd', key: 'scene' } as const, 'idle' as Scene)

/** Below this many band columns Clawd steps aside, so the other mods keep their width. */
export const MIN_COLUMNS = 70

// What the session is doing, in module memory: a reload starts it over, and the next event refills it.
let busy = false
let tool: { scene: ToolScene; at: number } | undefined
let reaction: { scene: Reaction; at: number } | undefined
let doneAt: number | undefined
let oopsAt: number | undefined
/** When the session last did anything. */
let activeAt: number | undefined
/** The compaction point last read, and whether the context is close to it. */
let point: Point | undefined
let isHeavy = false
/** Open asks, by tool call: when each began and the loop it is in. */
const pending = new Map<string, { since: number; agentId: string | undefined }>()
/** The tool calls under way, by id: whether each was allowed and began to run. */
const calls = new Map<string, { hasRun: boolean }>()
/** Running subagents, by id: when each was last heard from. */
const agents = new Map<string, number>()
/** The scene last written, and when; undefined until this load writes one. */
let shown: Scene | undefined
let shownAt = 0
/** When the one pending timer fires, if one is set. */
let wakeAt: number | undefined
/** The `sounds` option: on plays a clip as the party or the waiting begins. */
let isSoundOn = false

function factsAt(now: number): Facts {
  for (const [id, seen] of agents) if (now - seen > AGENT_STALE_MS) agents.delete(id)
  const since = [...pending.values()].map(p => p.since)

  return {
    busy,
    tool,
    reaction,
    waitingSince: since.length === 0 ? undefined : Math.min(...since),
    agents: agents.size,
    doneAt,
    oopsAt,
    activeAt,
    isHeavy,
  }
}

// Starts one of the mod's own two clips and returns at once: the clip plays (or, with no player,
// does not) in its own time, and no failure of it reaches the hook that asked.
function play($: EngineInterface, clip: 'done' | 'needs-you'): void {
  try {
    const playing = clip === 'done' ? $.audio.play({ asset: 'sounds/done.wav' }) : $.audio.play({ asset: 'sounds/needs-you.wav' })
    playing.catch(() => {})
  } catch {
    // No sound: nothing else changes.
  }
}

// Works out the scene and writes it when it changed. Each write redraws the whole band (and hands
// the other mods' buttons new press handles), so a change between two work scenes waits HOLD_MS.
async function refresh($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  const facts = factsAt(now)
  const want = sceneFor(facts, now)
  let wake = nextChange(facts, now)
  if (want !== shown) {
    if (isUrgent(shown, want) || now - shownAt >= HOLD_MS) {
      shown = want
      shownAt = now
      await update($, scene, () => want)
      const clip = isSoundOn ? soundFor(want) : undefined
      if (clip !== undefined) play($, clip)
    } else {
      const held = shownAt + HOLD_MS
      wake = wake === undefined ? held : Math.min(wake, held)
    }
  }
  if (wake !== undefined && (wakeAt === undefined || wake < wakeAt || wakeAt <= now)) {
    wakeAt = wake
    $.clock.after(Math.max(1, wake - now), () => {
      if (wakeAt === wake) wakeAt = undefined
      void refresh($).catch(() => {})
    })
  }
}

// A failed refresh must never fail the event it rode on.
async function settle($: EngineInterface): Promise<void> {
  await refresh($).catch(() => {})
}

/** Drops the main loop's open asks: its turn begins or ends with nothing asked. */
function dropMainAsks(): void {
  for (const [id, p] of pending) if (p.agentId === undefined) pending.delete(id)
}

/** A tool call came back, whatever became of it (run, refused, failed): its ask is over. True when it had one. */
function close(id: string | undefined): boolean {
  if (id === undefined) return false
  calls.delete(id)

  return pending.delete(id)
}

export const register: Register = (on, options) => {
  isSoundOn = options['sounds'] === 'on'

  on('session.start', async ($, e, next) => {
    activeAt = await $.clock.now().catch(() => undefined)
    await settle($)

    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    const now = await $.clock.now()
    activeAt = now
    if (e.agentId !== undefined) {
      agents.set(e.agentId, now)
    } else {
      busy = true
      tool = undefined
      reaction = undefined
      doneAt = undefined
      oopsAt = undefined
      dropMainAsks()
    }
    await settle($)

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const now = await $.clock.now()
    activeAt = now
    if (e.agentId !== undefined) {
      agents.delete(e.agentId)
      for (const [id, p] of pending) if (p.agentId === e.agentId) pending.delete(id)
    } else {
      const end = endOf(e.reason, e.isAborted)
      busy = false
      tool = undefined
      reaction = undefined
      dropMainAsks()
      doneAt = end === 'done' ? now : undefined
      oopsAt = end === 'oops' ? now : undefined
    }
    await settle($)

    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const now = await $.clock.now()
    const id = e.tool_use_id
    const isMain = e.agentId === undefined
    activeAt = now
    if (e.agentId !== undefined) {
      agents.set(e.agentId, now)
    } else if (busy) {
      tool = { scene: toolScene(e.tool), at: now }
    }
    if (id !== undefined) calls.set(id, { hasRun: false })
    // A question or a plan to approve waits on the person from the start.
    if (id !== undefined && PERSON_TOOLS.has(e.tool)) pending.set(id, { since: now - WAIT_DELAY_MS, agentId: e.agentId })
    await settle($)
    let out: ToolCallResult | undefined
    try {
      out = await next(e)

      return out
    } finally {
      const before = { reaction, isHeavy }
      if (isMain && busy) {
        // A refused call comes back here too, as an error: only a call that ran earns a reaction.
        const hasRun = id !== undefined && calls.get(id)?.hasRun === true
        const scene = hasRun && out !== undefined && !next.signal.aborted ? reactionOf(e, out) : undefined
        if (scene !== undefined) reaction = { scene, at: await $.clock.now().catch(() => now) }
        // The context grows inside a turn: weigh it against the point the last measure read.
        if (point !== undefined) isHeavy = await $.session.usage().then(usage => isHeavyLoad(usage.context, point), () => isHeavy)
      }
      if (close(id) || reaction !== before.reaction || isHeavy !== before.isHeavy) await settle($)
    }
  }).catch(async ($, e, next) => {
    // The hook above failed. The call goes on, and its ask must still end with it.
    try {
      return await next(e)
    } finally {
      if (close(e.tool_use_id)) await settle($)
    }
  })

  // An `ask` verdict puts the call to the person (or to the auto-mode classifier, which answers
  // inside WAIT_DELAY_MS). The verdict passes on unchanged. An ask already open keeps its time.
  on('tool.check', async ($, e, next) => {
    const verdict = await next(e)
    const id = e.tool_use_id
    if (verdict.decision === 'ask' && id !== undefined && !pending.has(id)) {
      const now = await $.clock.now()
      activeAt = now
      pending.set(id, { since: now, agentId: e.agentId })
      await settle($)
    }

    return verdict
  }).catch(($, e, next) => next(e))

  // A call that was allowed is about to run: whoever was asked has answered, so the waiting ends
  // here and not when the tool is done. A refusal never comes this way; it ends at `tool.call`.
  // A question to the person is its own run, and stays open.
  on('tool.run', async ($, e, next) => {
    const id = e.tool_use_id
    const call = id === undefined ? undefined : calls.get(id)
    if (call !== undefined) call.hasRun = true
    if (id !== undefined && !PERSON_TOOLS.has(e.tool) && pending.delete(id)) await settle($)

    return next(e)
  }).catch(($, e, next) => next(e))

  // The engine measures the session after each main turn. The compaction point comes from the
  // local (`summary`) breakdown, read only when due; the fill is weighed against it.
  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('context')) {
      if (isPointDue(e.context, point)) {
        point = await $.session.usage({ breakdown: 'summary' }).then(usage => pointOf(usage.context), () => point)
      }
      isHeavy = isHeavyLoad(e.context, point)
      await settle($)
    }

    return next(e)
  })

  // The band's arrangement: the engine stacks one row per mod, and Clawd stands beside the stack.
  on('ui.render', { component: 'AbovePromptList' }, async ($, e, next) => {
    if (e.props.hasSurvey || (e.surface !== 'desktop' && e.surface !== 'vscode')) return next(e)
    if (e.props.bodyColumns < MIN_COLUMNS) return next(e)
    const now = await read($, scene)
    // The other mods' rows fill the left, as the engine stacked them; Clawd keeps the right end.
    const rows = await next(e)
    const { Box, Svg } = $.ui.resolve(e as typeof e & { surface: 'desktop' })

    return (
      <Box flexDirection="row" alignItems="flex-start">
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>
          {rows}
        </Box>
        <Svg key="clawd" source={sceneSvg(now)} alt={ALT[now]} width={SCENE_WIDTH} height={SCENE_HEIGHT} isInteractive />
      </Box>
    )
  })
}
