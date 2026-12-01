// delegate: consistent subagent deployment. agent-radar picks a subagent's model and effort;
// this mod decides whether to delegate, how many, and what shape the brief has.
//
// What it does: adds a short policy to the system prompt and the Agent tool's description;
// sends the model one note when a turn makes a long run of read-only calls with no agent;
// checks each Agent call (deny once if the brief is vague or untagged, then add a footer with
// a return format, a done-when line and a no-spawn line; refuse an agent that starts agents);
// caps how many agents run, start in a turn and start in a session; toasts at token and
// five-hour-window levels (it never denies for those); counts everything for /delegate score.
//
// What it reads: tool names, the fields of an Agent call, usage numbers, rate-limit percents,
// the agent list. A subagent's answer is only measured for length, never kept or copied.
// What it calls on `$`: agent.list, clock.now, command.register, session.append,
// session.usage, state.*, store.*, ui.toast. No network, file or process call.
//
// Order with agent-radar: the content of an Agent call is rewritten here, in `tool.call`,
// which runs before `agent.spawn`. The `agent.spawn` hook below only counts and denies, and
// passes the event on unchanged, so the two mods can never rewrite the same field.
//
// Whose turn: the host raises `turn.start`, `turn.step`, `turn.complete` and `tool.call` for a
// subagent's and a teammate's loop too, with its `agentId`. What this mod keeps for a turn is
// the main turn's, so each of those hooks tells the two apart first.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Control, Counts, Gate, Seen } from '../types'
import {
  EMPTY_NOTE,
  KEEP_SESSIONS,
  POLICY_SECTION_ID,
  agentNote,
  capCheck,
  configOf,
  countDeny,
  countShape,
  countsFor,
  emptyCounts,
  emptyGate,
  endedBlank,
  fillControl,
  fillCounts,
  fillGate,
  fillSeen,
  gateAfter,
  gateWith,
  isCounted,
  isLive,
  judgeSpawn,
  nudgeText,
  parseArgs,
  policyText,
  remember,
  runAfter,
  scoreText,
  sessionKeys,
  statusText,
  storeKey,
  streakOf,
  sumCounts,
  tokensOf,
} from './policy'
import type { Config } from './policy'

const counts = atom({ plugin: 'delegate', key: 'counts' } as const, emptyCounts())
const gate = atom({ plugin: 'delegate', key: 'gate' } as const, emptyGate())
const seen = atom({ plugin: 'delegate', key: 'seen' } as const, [] as Seen)
const control = atom({ plugin: 'delegate', key: 'control' } as const, { on: true } as Control)

/** Agents that start within this many milliseconds of each other count as started together. */
const TOGETHER_MS = 3000
/** After this many refused briefs in one turn, the check lets the rest through. */
const BRIEF_DENY_LIMIT = 3
/** How many ids of set-aside agents are remembered. */
const ASIDE_KEEP = 500

/**
 * What one main turn has done so far. Lives in the module: a reload in the middle of a turn only loses it.
 * `agents` is every agent started while the turn ran (the turn cap); `own` is the ones the main loop
 * itself started, with their `stamps` (the nudge and the score: what a subagent starts is not the main model's choice).
 */
type TurnMemo = { run: number; agents: number; own: number; stamps: number[]; nudged: boolean; trigger: boolean; briefDenies: number }
const freshTurn = (): TurnMemo => ({ run: 0, agents: 0, own: 0, stamps: [], nudged: false, trigger: false, briefDenies: 0 })

let turnNow: TurnMemo = freshTurn()
/** Agents past the cap check whose start has not answered yet. A burst of starts claims its places here before any of them awaits. */
let inflight = 0
/** Agents this session has started, kept here so that a burst of starts sees the same number. -1 means: read it from the state first. */
let sessionSpawns = -1
/** Notes for the model, sent before its next request. Fixed text only. */
let pending: string[] = []
let isOn = true
/**
 * Ids of agents the caps leave out, as the spawn hook saw them start: forks, teammates and
 * workflow agents. The agent list is read with these taken out, so that "running" and
 * "a subagent" mean the same agents everywhere, whatever the list names.
 */
const aside = new Set<string>()

/** Runs work that must never break the call it rides on. */
async function guard(work: () => unknown): Promise<void> {
  try {
    await work()
  } catch {
    // A failed count costs a number, never a turn.
  }
}

function setAside(id: string): void {
  aside.add(id)
  if (aside.size > ASIDE_KEEP) aside.delete(aside.values().next().value as string)
}

async function commitCounts($: EngineInterface, fn: (value: Counts) => Counts): Promise<void> {
  await update($, counts, value => fn(fillCounts(value)))
}

async function commitGate($: EngineInterface, fn: (value: Gate) => Gate): Promise<void> {
  await update($, gate, value => fn(fillGate(value)))
}

async function commitSeen($: EngineInterface, fn: (value: Seen) => Seen): Promise<void> {
  await update($, seen, value => fn(fillSeen(value)))
}

async function commitControl($: EngineInterface, fn: (value: Control) => Control): Promise<void> {
  await update($, control, value => fn(fillControl(value)))
}

async function countsNow($: EngineInterface): Promise<Counts> {
  return fillCounts(await read($, counts))
}

async function gateNow($: EngineInterface): Promise<Gate> {
  return fillGate(await read($, gate))
}

async function seenNow($: EngineInterface): Promise<Seen> {
  return fillSeen(await read($, seen))
}

async function controlNow($: EngineInterface): Promise<Control> {
  return fillControl(await read($, control))
}

/**
 * Agents that run now, of the kind the caps hold: no fork, no teammate, no workflow agent.
 * These are the agents the spawn check counts, so an agent it lets through uncounted never
 * takes a place here. A failed read counts as none: the cap fails open.
 */
async function liveAgents($: EngineInterface): Promise<number> {
  try {
    const rows = await $.agent.list()

    return rows.filter(row => isLive(row) && !aside.has(row.id)).length
  } catch {
    return 0
  }
}

/** The type of the agent that made a call, or undefined when the list does not name it. */
async function callerType($: EngineInterface, id: string): Promise<string | undefined> {
  try {
    const rows = await $.agent.list()

    return rows.find(row => row.id === id)?.type
  } catch {
    return undefined
  }
}

/**
 * True when this loop is a subagent the counts are about: the agent list names it, and it is
 * no fork, teammate or workflow agent. An engine fork (compaction, memory) and a workflow's
 * agent carry ids the list does not name. A failed read says no: the turn is not counted.
 */
async function isSubagent($: EngineInterface, id: string): Promise<boolean> {
  if (aside.has(id)) return false
  try {
    return (await $.agent.list()).some(row => row.id === id && isCounted(row))
  } catch {
    return false
  }
}

/** Keeps this session's counts in the store, under its key. Counts with no key yet are not kept. */
async function snapshot($: EngineInterface): Promise<void> {
  const mine = await countsNow($)
  if (mine.key === 0) return
  await $.store.set(storeKey(mine.key), mine)
}

/** Drops the stored sessions beyond the newest 30. This session has a place among the 30 before its first snapshot. */
async function prune($: EngineInterface): Promise<void> {
  const mine = await countsNow($)
  for (const key of sessionKeys(await $.store.keys(), mine.key).slice(KEEP_SESSIONS)) await $.store.delete(storeKey(key))
}

/**
 * Makes the counts those of the session that runs now, whose key is its `startedAt`.
 * A reload of the mod finds its counts in the state and keeps them. A resumed session starts
 * a new process with the state empty and the same `startedAt`: its counts come back from the
 * store, so the session cap and the score go on where they were. Counts of another session
 * give way, with their gate and their memory of refused briefs.
 */
async function startSession($: EngineInterface, config: Config): Promise<void> {
  const usage = await $.session.usage()
  const had = await countsNow($)
  if (had.key === usage.startedAt) return
  let stored: Counts | undefined
  try {
    const kept = await $.store.get(storeKey(usage.startedAt))
    if (kept !== undefined) stored = fillCounts(kept)
  } catch {
    // A store that cannot be read brings nothing back: the session starts from the counts it has.
  }
  await commitCounts($, value => countsFor(value, usage.startedAt, stored))
  const mine = await countsNow($)
  if (had.key !== 0) {
    await commitGate($, () => gateWith(emptyGate(), mine, config))
    await commitSeen($, () => [])
  } else if (stored !== undefined) {
    await commitGate($, value => gateWith(value, mine, config))
  }
  sessionSpawns = -1
  await prune($)
}

/** /delegate reset: this session's counts start over, in the state and in the store. */
async function resetSession($: EngineInterface): Promise<void> {
  const usage = await $.session.usage()
  await commitCounts($, () => emptyCounts(usage.startedAt))
  await commitGate($, () => emptyGate())
  await commitSeen($, () => [])
  sessionSpawns = -1
  // Without this a resume would bring the cleared counts back from the last snapshot.
  await $.store.delete(storeKey(usage.startedAt))
}

/**
 * The conversation is over (a /clear, or a resume that puts another session in its place):
 * the counts, the memory of refused briefs and the pending notes go. The next main turn
 * finds the counts of the session that runs then.
 */
async function forget($: EngineInterface): Promise<void> {
  await commitCounts($, () => emptyCounts(0))
  await commitGate($, () => emptyGate())
  await commitSeen($, () => [])
  pending = []
  turnNow = freshTurn()
  sessionSpawns = -1
}

/**
 * The counts of the sessions the store keeps: the newest 30, this session among them with
 * its counts as they stand now. Undefined when the store cannot be read.
 */
async function sessionsNow($: EngineInterface): Promise<Counts[] | undefined> {
  try {
    const mine = await countsNow($)
    // After a /clear the counts have no key until the next turn: they still take one of the 30 places.
    const keys = sessionKeys(await $.store.keys(), mine.key).slice(0, mine.key === 0 ? KEEP_SESSIONS - 1 : KEEP_SESSIONS)
    const list: Counts[] = mine.key === 0 ? [mine] : []
    for (const key of keys) list.push(key === mine.key ? mine : fillCounts(await $.store.get(storeKey(key))))

    return list
  } catch {
    return undefined
  }
}

/** Folds the token total and the window percents into the gate and shows the toasts that earns. Warn only. */
async function foldGate($: EngineInterface, config: Config, patch: { five?: number; seven?: number }): Promise<void> {
  const total = (await countsNow($)).tokens
  // One read-modify-write, so that two events at once cannot overwrite each other: the toasts
  // are the ones the write that stood earned (the updater runs again on a version miss).
  let toasts: string[] = []
  await update($, gate, value => {
    const before = fillGate(value)
    const out = gateAfter(before, { five: patch.five ?? before.five, seven: patch.seven ?? before.seven, tokens: total }, config)
    toasts = out.toasts

    return out.gate
  })
  for (const text of toasts) $.ui.toast(text)
}

export const register: Register = (on, options) => {
  const config: Config = configOf(options)
  // Built once from the options: a thread is sent the same text for as long as it lives.
  const policy = policyText(config)
  const note = agentNote(config)

  on('session.start', async ($, e, next) => {
    await guard(() =>
      $.command.register({
        name: 'delegate',
        description: 'Delegation status and score: /delegate | status | score [all] | on | off | reset',
      }),
    )
    await guard(async () => {
      await startSession($, config)
      isOn = (await controlNow($)).on
      await prune($)
    })

    return next(e)
  })

  on('command.run', { command: 'delegate' }, async ($, e) => {
    const asked = parseArgs(e.args)
    if (asked.kind === 'bad') return { text: asked.usage }
    if (asked.kind === 'on' || asked.kind === 'off') {
      isOn = asked.kind === 'on'
      await commitControl($, () => ({ on: isOn }))

      return {
        text: isOn
          ? 'delegate is on.'
          : 'delegate is off: no nudge, no check and no cap. The policy text in the system prompt stays until the next session.',
      }
    }
    if (asked.kind === 'reset') {
      await guard(() => resetSession($))
      // The cleared counts no longer hold this turn's trigger: a turn that ends after a reset is
      // not credited against a trigger that is gone (it broke triggersDelegated <= triggers).
      turnNow = freshTurn()

      return { text: 'Counts cleared.' }
    }
    const mine = await countsNow($)
    const sessions = await sessionsNow($)
    const streak = sessions === undefined ? undefined : streakOf(sessions)
    if (asked.kind === 'score') {
      if (!asked.isAll) return { text: scoreText(mine, 'this session', streak) }
      const all = sessions ?? [mine]

      return { text: scoreText(sumCounts(all), `all ${all.length} stored sessions`, streak) }
    }

    return {
      text: statusText({
        counts: mine,
        gate: await gateNow($),
        isOn,
        live: await liveAgents($),
        config,
        streak,
      }),
    }
  })

  on('prompt.compose', async ($, e, next) => {
    const base = await next(e)
    if (!config.policyText || e.traits.includes('bare') || e.traits.includes('teammate')) return base
    if (base.sections.some(section => section.id === POLICY_SECTION_ID)) return base

    return { sections: [...base.sections, { id: POLICY_SECTION_ID, text: policy, scope: 'session' }] }
  })

  on('tool.describe', { tool: 'Agent' }, async ($, e, next) => {
    const base = await next(e)
    if (!config.policyText || base.description.includes(note)) return base

    return { ...base, description: `${base.description}\n\n${note}` }
  })

  on('turn.start', async ($, e, next) => {
    // A subagent's or a teammate's run starts a turn too. Only a main turn starts the count over:
    // otherwise each subagent that starts would clear the turn cap, the nudge and the score of the turn it runs in.
    if (e.agentId !== undefined) return next(e)
    turnNow = freshTurn()
    await guard(() => startSession($, config))

    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    // The main thread's read-only run. A subagent's calls are not counted here.
    if (isOn && e.agentId === undefined) {
      turnNow.run = runAfter(turnNow.run, e.tool, e.tool === 'Bash' ? e.command : undefined)
      if (config.nudgeRun > 0 && turnNow.run >= config.nudgeRun && !turnNow.trigger) {
        turnNow.trigger = true
        // Counted for the score even when the note itself is off.
        const isNudging = config.nudge && turnNow.own === 0
        if (isNudging) turnNow.nudged = true
        if (isNudging) pending.push(nudgeText(turnNow.run, config))
        await guard(() => commitCounts($, value => ({ ...value, triggers: value.triggers + 1, nudges: value.nudges + (isNudging ? 1 : 0) })))
      }
    }
    if (e.tool !== 'Agent' || !isOn) return next(e)

    // An Agent call: judge the brief, then pass it on as it is, with a footer, or refused.
    let nested = false
    let callerKind: string | undefined
    if (e.agentId !== undefined) {
      nested = true
      callerKind = await callerType($, e.agentId)
    }
    const known = await seenNow($)
    // The call may arrive malformed (the tool's own check comes later): read only strings.
    const judged = judgeSpawn(
      {
        type: typeof e.subagent_type === 'string' ? e.subagent_type : undefined,
        description: typeof e.description === 'string' ? e.description : '',
        prompt: typeof e.prompt === 'string' ? e.prompt : '',
      },
      { isNested: nested, callerType: callerKind, config, seen: known, isLoose: turnNow.briefDenies >= BRIEF_DENY_LIMIT },
    )
    const { verdict, shape } = judged
    await guard(async () => {
      if (shape !== undefined && judged.isFirst) await commitCounts($, value => countShape(value, shape))
      if (verdict.kind === 'deny') await commitCounts($, value => countDeny(value, verdict.why))
      if (verdict.kind === 'rewrite') await commitCounts($, value => ({ ...value, footers: value.footers + 1 }))
      const key = judged.key
      if (verdict.kind === 'deny' && key !== undefined) await commitSeen($, value => remember(value, key))
    })
    if (verdict.kind === 'deny') {
      if (verdict.why === 'vague' || verdict.why === 'untagged') turnNow.briefDenies += 1

      return { deny: verdict.reason }
    }
    if (verdict.kind === 'rewrite') return next({ ...e, prompt: verdict.prompt })

    return next(e)
  })

  // Caps and counts. This hook never changes the event: agent-radar's model pick runs beside it untouched.
  on('agent.spawn', async ($, e, next) => {
    if (e.fork || e.workflow !== undefined || e.isTeammate === true) {
      // Neither capped nor counted. Its id is set aside, so that nothing later takes it for a subagent.
      const started = await next(e)
      if (typeof started.agentId === 'string') setAside(started.agentId)

      return started
    }
    if (!isOn) return next(e)
    const live = await liveAgents($)
    if (sessionSpawns < 0) {
      const have = (await countsNow($)).spawns
      if (sessionSpawns < 0) sessionSpawns = have
    }
    // The check and the claim are one step, with no await between them, so that a burst of
    // starts in one message cannot all read the same numbers. The running cap is close, not exact:
    // the agent list may not name an agent that has just started.
    const refused = capCheck(live + inflight, turnNow.agents + inflight, sessionSpawns + inflight, config)
    if (refused !== undefined) {
      await guard(() => commitCounts($, value => countDeny(value, refused.why)))

      return { deny: refused.reason }
    }
    inflight += 1
    let started
    try {
      started = await next(e)
    } finally {
      inflight -= 1
    }
    if (started.deny === undefined && started.agentId !== undefined) {
      turnNow.agents += 1
      sessionSpawns += 1
      // An agent that a subagent starts takes a place under the caps, and no part in the main turn's score.
      if (e.parentAgentId === undefined) {
        turnNow.own += 1
        turnNow.stamps.push(await $.clock.now())
      }
      await guard(() => commitCounts($, value => ({ ...value, spawns: value.spawns + 1 })))
    }

    return started
  })

  on('turn.step', async function* ($, e, next) {
    // Notes wait for a main-loop request, so that a row never lands between a tool call and its result.
    if (e.agentId === undefined && pending.length > 0) {
      const notes = isOn ? pending : []
      pending = []
      if (notes.length > 0) {
        await guard(() => $.session.append({ message: { type: 'user', content: [{ type: 'text', text: notes.join('\n\n') }] } }))
      }
    }

    return yield* next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const usage = e.usage
    if (e.agentId !== undefined) {
      // The end of another loop's turn. Only a subagent's is counted: a fork, a teammate and a
      // workflow agent are not what "subagent tokens" and "a subagent ended with no answer" speak of.
      if (await isSubagent($, e.agentId)) {
        if (usage !== undefined) {
          const add = tokensOf(usage)
          await guard(async () => {
            await commitCounts($, value => ({ ...value, tokens: value.tokens + add }))
            await foldGate($, config, {})
          })
        }
        // Only the length of an answer is read, and only to see whether it is blank.
        if (isOn && endedBlank(e)) {
          await guard(() => commitCounts($, value => ({ ...value, empty: value.empty + 1 })))
          if (!pending.includes(EMPTY_NOTE)) pending.push(EMPTY_NOTE)
        }
      }

      // A subagent's text is its answer to its parent: it passes through untouched.
      return next(e)
    }
    const ended = turnNow
    await guard(async () => {
      if (isOn && ended.trigger && ended.own > 0) {
        await commitCounts($, value => ({ ...value, triggersDelegated: value.triggersDelegated + 1 }))
      }
      if (isOn && ended.own >= 2) {
        const first = Math.min(...ended.stamps)
        const last = Math.max(...ended.stamps)
        const together = ended.stamps.length >= 2 && last - first <= TOGETHER_MS
        await commitCounts($, value => ({ ...value, multi: value.multi + 1, multiParallel: value.multiParallel + (together ? 1 : 0) }))
      }
      await snapshot($)
    })
    // The next turn starts its own count; the agents of this one are done being counted.
    turnNow = freshTurn()

    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    await guard(() =>
      foldGate($, config, {
        five: e.rateLimits.find(limit => limit.kind === 'five_hour')?.percentUsed,
        seven: e.rateLimits.find(limit => limit.kind === 'seven_day')?.percentUsed,
      }),
    )

    return next(e)
  })

  on('session.end', async ($, e, next) => {
    // What was counted since the last main turn ended goes to the store, so that a resume finds it.
    // A /clear is left out: it ends the conversation, and its last snapshot is the one that stands.
    if (e.reason !== 'clear') await guard(() => snapshot($))
    // After a /clear or a resume the process goes on with another conversation, and no `session.start` says so.
    if (e.reason === 'clear' || e.reason === 'resume') await guard(() => forget($))

    return next(e)
  })
}
