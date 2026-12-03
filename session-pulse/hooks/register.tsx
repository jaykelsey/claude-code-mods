// session-pulse: which session needs you, which works, which is done, and what each is for.
//
// One writer, one atom. Hooks only note what happened (in module memory); the 1 s tick turns
// that into this session's status, beats its file, reads the other sessions' files and writes
// the `view` atom when what it shows changed. Times move in whole minutes, so an idle board
// redraws about once a minute.
//
// `$` calls: clock, state, store (`pin` only), session id/root/end/messages, env HOME, fs
// read/write/list/remove of ~/.claude/session-pulse/live only, agent.list, ui (open, resolve,
// toast), command.register, and, only with `/pulse pin on|test`, one app tool:
// mcp__ccd_sidebar__set_pinned on "self" (tool.check first, then tool.call when the check does not ask).
//
// What leaves this session, and when. The egress tests in hooks/pulse.test.ts hold the module to
// these two:
//   $.model.complete({ model: 'haiku' })  a short digest after each answer, for the goal and the
//                                         current step (`summaries`: on). Through this session's
//                                         own Anthropic client.
//   $.prompt.submit                       the briefing prompt, to Claude in this session, only
//                                         when the person runs /pulse brief.
// No $.http, $.process, $.mcp or other model call.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, FsEntry, Register, Timer } from 'claude-code'

import type { Row, View } from '../types'
import { AVATAR_MIN_COLUMNS, HEAD, avatarAlt, avatarCells, avatarSvg } from './avatar'
import {
  BUSY_BEAT_MS,
  IDLE_BEAT_MS,
  START,
  USAGE,
  bandWords,
  clean,
  closedFileOf,
  colorOf,
  fileOf,
  glyphOf,
  isPeerEntry,
  liveDirOf,
  liveFileName,
  parseArgs,
  parseFile,
  phaseMoves,
  projectName,
  settled,
  staleNames,
  statusOf,
  stateWord,
  timeWords,
  turnBegins,
  turnEnds,
  viewOf,
} from './model'
import type { Ask, LiveFile, Self, Status } from './model'
import {
  NO_STORY,
  SUMMARY_DELAY_MS,
  SUMMARY_MAX_TOKENS,
  SUMMARY_SYSTEM,
  applySummary,
  beginTurn,
  briefCounts,
  briefEntries,
  buildBriefPrompt,
  buildDigest,
  detailsOf,
  endTurn,
  goalOf,
  linesOf,
  parseSummary,
  questionOf,
  replay,
  restore,
  savedOf,
  setOwnGoal,
} from './story'
import type { HistoryRow, Saved, Story } from './story'

const PANE = 'pulse'
const PANE_TITLE = 'Sessions'
/** The one app tool Pulse may call, only for this session ("self"). */
export const PIN_TOOL = 'mcp__ccd_sidebar__set_pinned'
const PEER_READ_MS = 2_000
const QUESTION_TOOLS: Readonly<Record<string, Ask['kind']>> = { AskUserQuestion: 'question', ExitPlanMode: 'plan' }

const EMPTY_VIEW: View = {
  self: null,
  rows: [],
  folded: '',
  counts: { needs: 0, working: 0, failed: 0, ready: 0, idle: 0, offline: 0 },
  oldestNeed: null,
  pin: 'Pin while waiting: off',
}

const view = atom({ plugin: 'session-pulse', key: 'view' } as const, EMPTY_VIEW)

// ---------------------------------------------------------------------------
// Module memory: what the hooks saw. A reload starts it over; session.start fills it again.
// ---------------------------------------------------------------------------

type PinMemory = {
  isOn: boolean
  /** A `/pulse pin` this run: the saved choice read at the start no longer applies. */
  isChosen: boolean
  /** Whether Pulse pinned this session itself; it never unpins a pin it did not set. */
  isPinned: boolean
  isBusy: boolean
  /** Why pinning stopped, once it did. */
  stopped?: string
}

type Memory = {
  self: Self
  asks: Map<string, Ask>
  background: number
  home?: string
  selfId?: string
  /** The app's title for this session, from the prompt and start hooks. */
  title?: string
  /** A name set with `/pulse name`, kept in this session's own file. */
  label?: string
  /** What this session is about: its requests, its goal, its last result. Kept here only; the file gets its lines. */
  story: Story
  /** The summary that follows the last answer. */
  summaryTimer?: Timer
  isSummarizing: boolean
  /** An answer came while a summary was under way: one more follows it. */
  isSummaryDue: boolean
  project: string
  lastBeatAt: number
  lastPrint?: string
  lastReadAt: number
  isDirty: boolean
  cache: Map<string, { size: number; mtimeMs: number; file?: LiveFile }>
  writes: Promise<void>
  /** The session whose end was seen last: it does not beat again unless the process moves on and comes back to it. */
  ended?: string
  /** The one tick. A second start cancels the first, so two never run. */
  ticker?: Timer
  isTicking: boolean
  viewKey: string
  pin: PinMemory
  ready: Promise<void>
}

export function newMemory(): Memory {
  return {
    self: START,
    asks: new Map(),
    background: 0,
    story: NO_STORY,
    isSummarizing: false,
    isSummaryDue: false,
    project: 'session',
    lastBeatAt: 0,
    lastReadAt: Number.NEGATIVE_INFINITY,
    isDirty: true,
    cache: new Map(),
    writes: Promise.resolve(),
    isTicking: false,
    viewKey: '',
    pin: { isOn: false, isChosen: false, isPinned: false, isBusy: false },
    ready: Promise.resolve(),
  }
}

/** Started over at each register (a load or a reload), so nothing outlives the module's own life. */
let memory = newMemory()
/** Set only while Pulse's own pin call is under way: any other call of the pin tool is somebody else's. */
let isOwnPin = false
/** The `summaries` option. Off: no model call; the goal is the person's own or the first request. */
let hasSummaries = true

async function guard(work: () => unknown): Promise<void> {
  try {
    await work()
  } catch {
    // Pulse only watches. A failed read or write costs one beat, never a turn or a tool call.
  }
}

// ---------------------------------------------------------------------------
// The tick
// ---------------------------------------------------------------------------

async function liveDir($: EngineInterface): Promise<string | undefined> {
  if (memory.home === undefined) {
    const home = await $.env.get('HOME')
    if (home === undefined || home === '') return undefined
    memory.home = home
  }
  return liveDirOf(memory.home)
}

/** Writes this session's own file, after any write before it. A beat that comes after the session's end is dropped. */
function writeOwn($: EngineInterface, dir: string, id: string, text: string, isClosing = false): Promise<void> {
  const name = liveFileName(id)
  if (name === undefined) return memory.writes
  memory.writes = memory.writes
    .then(async () => {
      if (!isClosing && memory.ended === id) return
      await $.fs.write(`${dir}/${name}`, text)
    })
    .catch(() => undefined)
  return memory.writes
}

/** Removes this session's own file, after any write before it. A file that is not there costs nothing. */
function removeOwn($: EngineInterface, dir: string, id: string): Promise<void> {
  const name = liveFileName(id)
  if (name === undefined) return memory.writes
  memory.writes = memory.writes.then(() => $.fs.remove(`${dir}/${name}`)).catch(() => undefined)
  return memory.writes
}

/** The name this session shows: its `/pulse name`, else the app title, else the project folder. */
function selfTitle(): string {
  return memory.label ?? memory.title ?? memory.project
}

/** Beats this session's file when due: every 2 s while working or waiting, every 5 s else, at once on a change. */
async function publish($: EngineInterface, status: Status, now: number): Promise<void> {
  await memory.ready
  const dir = await liveDir($)
  if (dir === undefined) return
  const id = await $.session.id()
  if (liveFileName(id) === undefined || memory.ended === id) return
  if (memory.selfId !== id) await moveTo($, dir, id, now)
  const isBusy = status.state === 'needs' || status.state === 'working'
  const every = isBusy ? BUSY_BEAT_MS : IDLE_BEAT_MS
  const lines = linesOf(memory.story)
  const print = JSON.stringify([status.state, status.since, status.words, status.ask, selfTitle(), memory.project, lines, memory.story.own !== undefined])
  if (!memory.isDirty && print === memory.lastPrint && now - memory.lastBeatAt < every) return
  memory.isDirty = false
  memory.lastPrint = print
  memory.lastBeatAt = now
  const file = fileOf({ id, now, every, project: memory.project, title: selfTitle(), status, lines })
  await writeOwn($, dir, id, JSON.stringify({ ...file, ...ownMarks() }))
}

/** What only this session's own copy of its file carries: its `/pulse name`, and that its goal is the person's. */
function ownMarks(): { label?: string; goalBy?: 'you' } {
  return { ...(memory.label === undefined ? {} : { label: memory.label }), ...(memory.story.own === undefined ? {} : { goalBy: 'you' as const }) }
}

/** Lists the live folder and reads the files that changed since the last look; never this session's own. */
async function readPeers($: EngineInterface, now: number): Promise<void> {
  if (now - memory.lastReadAt < PEER_READ_MS) return
  memory.lastReadAt = now
  const dir = await liveDir($)
  if (dir === undefined) return
  const own = memory.selfId === undefined ? undefined : liveFileName(memory.selfId)
  let entries: readonly FsEntry[] = []
  try {
    entries = await $.fs.list(dir)
  } catch {
    // No folder yet: no session has published.
  }
  // Files of sessions long gone, a few at a look. Another session may sweep one first: that costs nothing.
  for (const name of staleNames(entries, own, now)) {
    try {
      await $.fs.remove(`${dir}/${name}`)
    } catch {
      // Gone already.
    }
  }
  const seen = new Set<string>()
  for (const entry of entries) {
    if (!isPeerEntry(entry, own, now)) continue
    seen.add(entry.name)
    const known = memory.cache.get(entry.name)
    if (known !== undefined && known.size === entry.size && known.mtimeMs === entry.mtimeMs) continue
    try {
      const file = parseFile(await $.fs.read(`${dir}/${entry.name}`), now)
      // A file caught mid-write reads as broken: it keeps what it said before.
      const isOwnName = file !== undefined && liveFileName(file.id) === entry.name
      memory.cache.set(entry.name, { size: entry.size, mtimeMs: entry.mtimeMs, file: isOwnName ? file : known?.file })
    } catch {
      // Gone between the listing and the read.
    }
  }
  for (const name of [...memory.cache.keys()]) if (!seen.has(name)) memory.cache.delete(name)
}

/** Writes the view only when what it shows changed. */
async function commitView($: EngineInterface, next: View): Promise<void> {
  const key = JSON.stringify(next)
  if (key === memory.viewKey) return
  memory.viewKey = key
  await update($, view, () => next)
}

/** The background agents still at work: a session whose turn ended with agents out is not idle. */
async function countBackground($: EngineInterface): Promise<void> {
  const agents = await $.agent.list()
  memory.background = agents.filter(agent => agent.status === 'running' || agent.status === 'pending' || agent.status === 'waiting').length
}

function pinLine(pin: PinMemory): string {
  if (pin.stopped !== undefined) return `Pin while waiting: stopped (${pin.stopped})`
  return pin.isOn ? 'Pin while waiting: on' : 'Pin while waiting: off'
}

async function tick($: EngineInterface): Promise<void> {
  if (memory.isTicking) return
  memory.isTicking = true
  try {
    const now = await $.clock.now()
    await guard(() => countBackground($))
    const status = statusOf(memory.self, memory.asks.values(), memory.background, now)
    await guard(() => publish($, status, now))
    await guard(() => readPeers($, now))
    const self: Row = {
      id: memory.selfId ?? 'self',
      title: selfTitle(),
      state: status.state,
      words: status.words,
      time: timeWords(status.state, status.since, now),
      isSelf: true,
      ...linesOf(memory.story),
      ...(status.ask === undefined ? {} : { ask: status.ask }),
    }
    const files = [...memory.cache.values()].flatMap(entry => (entry.file === undefined ? [] : [entry.file]))
    await guard(() => commitView($, viewOf({ self, files, selfId: memory.selfId, now, pin: pinLine(memory.pin) })))
    pinStep($, status.state === 'needs')
  } finally {
    memory.isTicking = false
  }
}

// ---------------------------------------------------------------------------
// The summary: the goal and the current step
// ---------------------------------------------------------------------------

/** A summary follows an answer after a short wait; a newer answer moves it. */
function scheduleSummary($: EngineInterface): void {
  if (!hasSummaries) return
  memory.summaryTimer?.cancel()
  memory.summaryTimer = $.clock.after(SUMMARY_DELAY_MS, () => {
    memory.summaryTimer = undefined
    void summarize($).catch(() => undefined)
  })
}

/**
 * A short digest goes to Haiku through this session's own Anthropic client, and its reading becomes
 * the goal and the current step. A failed or refused call is silent: the lines stay as they were.
 */
async function summarize($: EngineInterface): Promise<void> {
  const mine = memory
  if (mine.isSummarizing) {
    mine.isSummaryDue = true
    return
  }
  const id = mine.selfId
  const story = mine.story
  if (id === undefined || story.count === 0) return
  mine.isSummarizing = true
  try {
    const reply = await $.model.complete({ model: 'haiku', system: SUMMARY_SYSTEM, prompt: buildDigest(story), maxTokens: SUMMARY_MAX_TOKENS })
    const read = reply.isAnswered ? parseSummary(reply.text) : undefined
    // A reply that lands after a /clear, a resume or a reload is about a session that is gone.
    if (read !== undefined && memory === mine && mine.selfId === id) mine.story = applySummary(mine.story, read, story.count)
  } finally {
    mine.isSummarizing = false
    const isDue = mine.isSummaryDue
    mine.isSummaryDue = false
    if (isDue && memory === mine && mine.selfId === id) scheduleSummary($)
  }
}

// ---------------------------------------------------------------------------
// The briefing
// ---------------------------------------------------------------------------

/**
 * `/pulse brief`: the other sessions' records go to Claude in this session, as one prompt of the
 * person's, after the command has returned (a prompt sent inside a command would wait on it).
 */
async function sendBrief($: EngineInterface, prompt: string): Promise<void> {
  try {
    const sent = await $.prompt.submit({ text: prompt, asUser: true })
    if (sent.drop !== undefined) $.ui.toast(`The briefing was not sent: ${clean(sent.drop, 80) || 'refused'}`)
  } catch {
    $.ui.toast('The briefing could not be sent to Claude.')
  }
}

// ---------------------------------------------------------------------------
// Pin while waiting
// ---------------------------------------------------------------------------

/** What a pin call came to: done, or why not. */
export function pinOutcome(result: unknown): string | undefined {
  if (typeof result !== 'object' || result === null) return 'no answer'
  const one = result as { deny?: unknown; isError?: unknown; text?: unknown }
  if (typeof one.deny === 'string') return clean(one.deny, 60) || 'refused'
  if (one.isError === true) return clean(one.text, 60) || 'the app refused'
  return undefined
}

/** Why Pulse stops pinning when the app would put a permission prompt in front of the person for each pin. */
const PIN_ASKS = 'the app asks before each pin'

/**
 * One pin or unpin of this session. Resolves to why it failed, or undefined. The permission check
 * is asked first: a pin that would wait on the person's approval is not called at all.
 */
async function setPinned($: EngineInterface, pinned: boolean): Promise<string | undefined> {
  isOwnPin = true
  try {
    const input = { session_id: 'self', pinned }
    const verdict = await $.tool.check({ tool: PIN_TOOL, input })
    if (verdict.decision === 'ask') return PIN_ASKS
    return pinOutcome(await $.tool.call({ tool: PIN_TOOL, ...input }))
  } catch (error) {
    return clean(error instanceof Error ? error.message : String(error), 60) || 'the call failed'
  } finally {
    isOwnPin = false
  }
}

/** Pins this session while it waits on you and unpins it after; one call at a time, never awaited by a hook. */
function pinStep($: EngineInterface, isWaiting: boolean): void {
  const pin = memory.pin
  if (pin.isBusy || pin.stopped !== undefined) return
  const want = pin.isOn && isWaiting
  if (want === pin.isPinned) return
  pin.isBusy = true
  void setPinned($, want).then(failure => {
    pin.isBusy = false
    if (failure === undefined) {
      pin.isPinned = want
      return
    }
    // The first reason stands: an ask seen by the check hook says more than the deny it caused.
    pin.stopped ??= failure
    pin.isOn = false
  })
}

/** `/pulse pin test`: pin, then unpin, and say what happened. */
async function pinTest($: EngineInterface): Promise<string> {
  const first = await setPinned($, true)
  if (first !== undefined) {
    memory.pin.stopped = first
    memory.pin.isOn = false
    return `Pinning does not work here: ${first}. Pin while waiting stays off.`
  }
  const second = await setPinned($, false)
  if (second !== undefined) return `This session was pinned, but unpinning failed: ${second}. Unpin it from the sidebar menu.`
  memory.pin.stopped = undefined
  return 'Pinning works: this session was pinned and unpinned. Turn it on with /pulse pin on.'
}

// ---------------------------------------------------------------------------
// Start, end and the file's own name
// ---------------------------------------------------------------------------

/**
 * A session that is over leaves the folder: its file is removed, and the lines a summary wrote go
 * with it. One with a `/pulse name` or a `/pulse goal` of the person's is left closed instead, with
 * only those, so they are there for a resume; readers skip a closed file.
 */
async function leave($: EngineInterface, dir: string, id: string, now: number): Promise<void> {
  const own = memory.story.own
  if (memory.label === undefined && own === undefined) {
    await removeOwn($, dir, id)
    return
  }
  const file = closedFileOf({ id, now, project: memory.project, title: selfTitle() })
  await writeOwn($, dir, id, JSON.stringify({ ...file, ...(own === undefined ? {} : { goal: own }), ...ownMarks() }), true)
}

/** What Pulse knows of one session only (its app title, its `/pulse name`, its story) goes when that session does. */
function forget(): void {
  memory.selfId = undefined
  memory.title = undefined
  memory.label = undefined
  memory.story = NO_STORY
  memory.summaryTimer?.cancel()
  memory.summaryTimer = undefined
  memory.isSummaryDue = false
  memory.lastPrint = undefined
  memory.isDirty = true
}

async function closeLive($: EngineInterface, id: string): Promise<void> {
  memory.ended = id
  const dir = await liveDir($)
  if (dir !== undefined) await leave($, dir, id, await $.clock.now())
  forget()
}

/**
 * The process goes on under another session id (a /clear or a resume; no start fires for it). With
 * no end seen for the session before, its file leaves here. What the new session's own file and
 * transcript hold comes back.
 */
async function moveTo($: EngineInterface, dir: string, id: string, now: number): Promise<void> {
  const previous = memory.selfId
  if (previous !== undefined) {
    await leave($, dir, previous, now)
    forget()
  }
  memory.selfId = id
  await recall($, dir, id)
}

/** What a session's own file kept: a `/pulse name`, a goal, the last lines. Nothing for a new session. */
async function savedIn($: EngineInterface, dir: string, id: string): Promise<Saved> {
  const name = liveFileName(id)
  if (name === undefined) return {}
  try {
    return savedOf(await $.fs.read(`${dir}/${name}`))
  } catch {
    // A new session: no file yet.
    return {}
  }
}

/** The transcript so far, for a session Pulse joins late (a resume, a first install). Read once, kept in memory only. */
async function history($: EngineInterface): Promise<readonly HistoryRow[]> {
  try {
    const rows: unknown = await $.session.messages()
    return Array.isArray(rows) ? (rows as HistoryRow[]) : []
  } catch {
    return []
  }
}

/**
 * What is known of a session when Pulse joins it. Its own file gives back the `/pulse name`, the
 * person's goal and, after a reload, the lines it showed; its transcript gives the requests so far.
 */
async function recall($: EngineInterface, dir: string, id: string): Promise<void> {
  const saved = await savedIn($, dir, id)
  if (saved.label !== undefined && memory.label === undefined) memory.label = saved.label
  const story = memory.story.count === 0 ? replay(await history($)) : memory.story
  // A `/pulse goal` typed while the transcript was read stands.
  const own = memory.story.own
  if (memory.selfId === id) memory.story = restore(own === undefined ? story : { ...story, own }, saved)
}

/** At the start: the project, the saved pin choice, and what this session's own file and transcript hold. */
async function startLive($: EngineInterface): Promise<void> {
  memory.project = projectName(await $.session.root())
  const saved = await $.store.get('pin')
  if (!memory.pin.isChosen) memory.pin.isOn = saved === true
  const dir = await liveDir($)
  const id = await $.session.id()
  if (dir === undefined || liveFileName(id) === undefined) return
  memory.selfId = id
  await recall($, dir, id)
}

/** The `/pulse name` a file carries, if any. */
export function labelOf(text: string): string | undefined {
  try {
    const raw = JSON.parse(text) as { label?: unknown }
    const label = clean(raw.label, 60)
    return label === '' ? undefined : label
  } catch {
    return undefined
  }
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

/** The command that starts the standalone board, for a mod installed at `root`. */
export function windowCommand(root: string): string {
  return `python3 "${root.replace(/\/+$/, '')}/bin/pulse-watch.py"`
}

function countsLine(view: View): string {
  const parts: string[] = []
  for (const state of ['needs', 'working', 'ready', 'failed'] as const) {
    const count = view.counts[state]
    if (count > 0) parts.push(`${glyphOf(state)} ${count} ${stateWord(state, count)}`)
  }
  return parts.length === 0 ? 'nothing else running' : parts.join(' · ')
}

// ---------------------------------------------------------------------------
// The mod
// ---------------------------------------------------------------------------

export const register: Register = (on, options) => {
  memory = newMemory()
  hasSummaries = String(options?.summaries ?? 'on').trim().toLowerCase() !== 'off'

  on('session.start', async ($, e, next) => {
    await guard(() =>
      $.command.register({
        name: 'pulse',
        description: 'Open the board of sessions (needs you, working, ready, and what each is for). /pulse next, /pulse brief, /pulse window, /pulse goal [<text>|auto], /pulse name <label>, /pulse pin on|off|test',
      }),
    )
    // No turn runs at a start or a reload: a turn still marked as running is left over.
    memory.self = settled(memory.self, await $.clock.now())
    memory.asks.clear()
    memory.isDirty = true
    memory.ready = startLive($).catch(() => undefined)
    await guard(() => {
      memory.ticker?.cancel()
      memory.ticker = $.clock.every(1000, () => {
        void tick($)
      })
    })

    return next(e)
  })

  on('session.end', async ($, e, next) => {
    await guard(() => closeLive($, e.sessionId))

    return next(e)
  })

  // The app's title for this session rides on the prompt and start hooks.
  on('classic.UserPromptSubmit', ($, e, next) => {
    const title = clean(e.session_title, 60)
    if (title !== '' && title !== memory.title) {
      memory.title = title
      memory.isDirty = true
    }
    return next(e)
  })

  on('classic.SessionStart', ($, e, next) => {
    const title = clean(e.session_title, 60)
    if (title !== '') memory.title = title
    return next(e)
  })

  // A subagent's turn carries its agent id: it is not this session's, and its prompt is not a request of the person's.
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      memory.self = turnBegins(memory.self, e.turnId, await $.clock.now())
      await guard(() => {
        memory.story = beginTurn(memory.story, e.text)
      })
    }
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const isMain = e.agentId === undefined
    if (isMain) memory.self = turnBegins(memory.self, e.turnId, await $.clock.now())
    let phase: 'thinking' | 'writing' | 'tool' = 'thinking'
    for await (const chunk of next(e)) {
      if (isMain && chunk.kind === 'text' && phase !== 'writing') {
        phase = 'writing'
        memory.self = phaseMoves(memory.self, 'writing')
      } else if (isMain && chunk.kind === 'tool') {
        phase = 'tool'
        memory.self = phaseMoves(memory.self, 'tool', chunk.name)
      } else if (isMain && chunk.kind === 'thinking' && phase !== 'thinking') {
        phase = 'thinking'
        memory.self = phaseMoves(memory.self, 'thinking')
      }
      yield chunk
    }
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      memory.self = turnEnds(memory.self, e.reason, await $.clock.now())
      await guard(() => {
        memory.story = endTurn(memory.story, e.reason, e.answer)
        if (e.reason === 'answer') scheduleSummary($)
      })
    }
    return next(e)
  })

  on('session.compact', async ($, e, next) => {
    const before = memory.self
    memory.self = phaseMoves(memory.self, 'compacting')
    try {
      return await next(e)
    } finally {
      if (memory.self.phase === 'compacting') memory.self = phaseMoves(memory.self, before.phase ?? 'thinking', before.tool)
    }
  })

  // A question or a plan waits on the person from the moment it opens; any other tool only
  // when the permission check asks (below). Every ask ends when its call returns.
  on('tool.call', async ($, e, next) => {
    if (isOwnPin && e.tool === PIN_TOOL) return next(e)
    const id = e.tool_use_id
    const kind = QUESTION_TOOLS[e.tool]
    if (kind !== undefined) {
      const text = kind === 'question' ? questionOf(e) : undefined
      memory.asks.set(id, { kind, since: await $.clock.now(), ...(text === undefined ? {} : { text }) })
    }
    const isMainTool = e.agentId === undefined && memory.self.state === 'working'
    if (isMainTool) memory.self = phaseMoves(memory.self, 'tool', e.tool)
    try {
      return await next(e)
    } finally {
      memory.asks.delete(id)
      if (isMainTool && memory.self.phase === 'tool') memory.self = phaseMoves(memory.self, 'thinking')
    }
  })

  on('tool.check', async ($, e, next) => {
    const verdict = await next(e)
    if (isOwnPin && e.tool === PIN_TOOL) {
      // Pulse's own pin must never put a dialog in front of the person: an ask here stops pinning.
      if (verdict.decision !== 'ask') return verdict
      memory.pin.stopped = PIN_ASKS
      memory.pin.isOn = false
      return { decision: 'deny', reason: 'session-pulse does not pin when that needs your approval' }
    }
    const id = e.tool_use_id
    if (verdict.decision === 'ask' && id !== undefined && QUESTION_TOOLS[e.tool] === undefined) {
      memory.asks.set(id, { kind: 'permission', tool: e.tool, since: await $.clock.now() })
    }
    return verdict
  })

  on('classic.Elicitation', async ($, e, next) => {
    memory.asks.set(`elicit:${e.elicitation_id ?? e.mcp_server_name}`, { kind: 'input', tool: clean(e.mcp_server_name, 24), since: await $.clock.now() })
    return next(e)
  })

  on('classic.ElicitationResult', ($, e, next) => {
    memory.asks.delete(`elicit:${e.elicitation_id ?? e.mcp_server_name}`)
    return next(e)
  })

  on('command.run', { command: 'pulse' }, async ($, e) => {
    const asked = parseArgs(e.args)
    if (asked.kind === 'bad' || asked.kind === 'help') return { text: USAGE }
    if (asked.kind === 'open') {
      await $.ui.open({ id: PANE, title: PANE_TITLE })
      return { text: 'Sessions board opened.' }
    }
    if (asked.kind === 'window') {
      // A mod cannot open a window of the system's. The board's own program can run in one: it reads
      // the status files and needs no session. This only says how to start it; nothing is run.
      return {
        text: `The board can run in a terminal window of its own, with no session behind it. In a new terminal window:\n\n  ${windowCommand($.plugin.root)}\n\nAdd --web to see it as a page of tiles in a browser window, served to this computer only: each tile also shows what Claude last said in that session (read from the end of its transcript; --no-transcripts turns that off), and you can rename, annotate, pin, hide and reorder tiles (kept in ~/.claude/session-pulse/board-edits.json). It reads every 2 seconds and never writes a status file. q quits; --bell rings when a session starts to wait on you.`,
        isTextDisplayOnly: true,
      }
    }
    if (asked.kind === 'next') {
      const need = (await read($, view)).oldestNeed
      const text = need === null ? 'No other session waits on you.' : `${need.title} needs you: ${need.words} (${need.time}).`
      $.ui.toast(text)
      // The words come from another session's file: they are shown to the person and never handed to the model.
      return { text, isTextDisplayOnly: true }
    }
    if (asked.kind === 'name') {
      memory.label = asked.label === '' ? undefined : asked.label
      memory.isDirty = true
      return { text: memory.label === undefined ? 'This session shows its app title again.' : `This session shows as "${memory.label}".` }
    }
    if (asked.kind === 'goal') {
      if (asked.mode === 'show') {
        const goal = goalOf(memory.story)
        const from = goal?.source === 'you' ? 'set by you' : goal?.source === 'summary' ? 'from the summary' : 'from your first request'
        // A summary's words are shown to the person and never handed to the model.
        return { text: goal === undefined ? 'This session has no goal yet: it gets one from your first request.' : `Goal (${from}): ${goal.text}`, isTextDisplayOnly: true }
      }
      memory.story = setOwnGoal(memory.story, asked.mode === 'set' ? asked.text : '')
      memory.isDirty = true
      if (asked.mode === 'set') return { text: `This session's goal on the board: "${memory.story.own ?? ''}". /pulse goal auto hands it back.` }
      return { text: hasSummaries ? 'The goal follows the summaries again.' : 'The goal is your first request again (summaries are off).' }
    }
    if (asked.kind === 'brief') {
      const now = await $.clock.now()
      await guard(() => readPeers($, now))
      const files = [...memory.cache.values()].flatMap(entry => (entry.file === undefined ? [] : [entry.file]))
      const { entries, left } = briefEntries(files, memory.selfId, now)
      if (entries.length === 0) return { text: 'No other session on this machine right now: there is nothing to brief you on.', isTextDisplayOnly: true }
      const prompt = buildBriefPrompt(entries, left)
      $.clock.after(1, () => void sendBrief($, prompt))
      return { text: `Asking Claude for a briefing on ${entries.length} other session${entries.length === 1 ? '' : 's'}: ${briefCounts(entries)}.`, isTextDisplayOnly: true }
    }
    if (asked.mode === 'test') return { text: await pinTest($) }
    const isOn = asked.mode === 'on'
    memory.pin.isOn = isOn
    memory.pin.isChosen = true
    if (isOn) memory.pin.stopped = undefined
    await guard(() => $.store.set('pin', isOn))
    return { text: isOn ? 'Pin while waiting is on: a session that waits on you is pinned in the sidebar, then unpinned.' : 'Pin while waiting is off.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const shown = await read($, view)
    const line = (row: Row, tag?: string) => (
      <Box key={`row-${row.id}`} gap={1}>
        <Text color={colorOf(row.state)}>{glyphOf(row.state)}</Text>
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          <Text wrap="truncate-end" bold={row.state === 'needs'} dimColor={row.state === 'offline'}>
            {row.title}
          </Text>
        </Box>
        {tag !== undefined && <Text dimColor>{tag}</Text>}
        <Text color={row.state === 'needs' ? 'warning' : row.state === 'failed' ? 'error' : undefined} dimColor={row.state !== 'needs' && row.state !== 'failed'} wrap="truncate-end">
          {row.words}
        </Text>
        <Text dimColor>{row.time}</Text>
      </Box>
    )

    // Left of a row: the session's companion, as tall as the row and its lines.
    const hasFaces = e.props.bodyColumns >= AVATAR_MIN_COLUMNS
    const face = (row: Row, lines: number) => {
      if (e.surface === 'terminal') {
        const { Raster } = $.ui.resolve(e)
        const frame = avatarCells(row.id, row.state, lines)
        return <Raster key={`face-${row.id}`} columns={frame.columns} rows={frame.rows} cells={frame.cells} />
      }
      const { Svg } = $.ui.resolve(e)
      const scale = lines > 1 ? 2 : 1
      return <Svg key={`face-${row.id}`} source={avatarSvg(row.id, row.state, scale)} alt={avatarAlt(row.title)} width={HEAD.width * scale} height={HEAD.height * scale} />
    }

    // Under a row: what the session is for, and its current step, last result or question.
    const details = (row: Row) =>
      detailsOf(row).map(detail => (
        <Box key={`${detail.label.toLowerCase()}-${row.id}`} gap={1} marginLeft={2}>
          <Text dimColor>{detail.label}</Text>
          <Box flexGrow={1} flexShrink={1} minWidth={0}>
            <Text wrap="truncate-end" dimColor={detail.label !== 'Goal' && detail.label !== 'Asks'} color={detail.label === 'Asks' ? 'warning' : undefined}>
              {detail.text}
            </Text>
          </Box>
        </Box>
      ))

    // A session on the board: its avatar, then its row and the lines under it.
    const entry = (row: Row, tag?: string) => {
      const under = details(row)
      if (!hasFaces) return [line(row, tag), ...under]
      return [
        <Box key={`who-${row.id}`} gap={1}>
          <Box flexShrink={0}>{face(row, 1 + under.length)}</Box>
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
            {line(row, tag)}
            {under}
          </Box>
        </Box>,
      ]
    }

    return (
      <Box flexDirection="column">
        <Box gap={2}>
          <Text bold>Sessions</Text>
          <Text dimColor>{countsLine(shown)}</Text>
        </Box>
        {shown.self !== null && entry(shown.self, 'this session')}
        {shown.rows.length === 0 && <Text dimColor>No other session on this machine right now.</Text>}
        {shown.rows.flatMap(row => entry(row))}
        {shown.folded !== '' && <Text dimColor>{shown.folded}</Text>}
        <Text dimColor>/pulse next names the session that waited longest · /pulse brief asks Claude for a briefing · {shown.pin}</Text>
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const below = await next(e)
    if (e.props.hasSurvey) return below
    const words = bandWords(await read($, view))
    if (words === undefined) return below
    const { Box, Text } = $.ui.resolve(e)
    const own = (
      <Box key="pulse-band" gap={2}>
        {words.lead !== undefined && (
          <Text color="warning" bold wrap="truncate-end">
            {words.lead}
          </Text>
        )}
        {words.parts.map(part => (
          <Text key={`part-${part}`} dimColor>
            {part}
          </Text>
        ))}
        <Text dimColor>/pulse</Text>
      </Box>
    )

    return (
      <Box flexDirection="column">
        {below}
        {own}
      </Box>
    )
  })
}
