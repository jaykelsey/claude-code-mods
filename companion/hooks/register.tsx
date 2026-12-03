// companion: a pixel character that shows what Claude is doing right now, in plain words. A row
// above the prompt on every surface, and a pane (`/companion`) with the character, a thought
// bubble of Claude's own thinking, and badges for the language and the database in use.
//
// What it reads: the main session's thinking text and tool inputs, in memory, to pick the scene.
// A background command, monitor or workflow is remembered by the description Claude wrote for it.
// What it keeps: the activity sentence, the badge names, the running jobs and, while a turn runs,
// the last lines of thinking, in the session's own state. A subagent's thinking and tool inputs
// are never read. It reads and writes no file and uses no store.
//
// Once, when a background job starts and the `estimate` option is `on`, it asks Haiku how many
// minutes are left. The question is the job's name and a short command or summary. The command
// is not kept once the question has been sent. No other model is asked, and nothing else is sent.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer, ToolCallResult } from 'claude-code'

import type { Database, Job, JobEstimate, Now } from '../types'
import {
  AGE_MS,
  AGENT_STALE_MS,
  HOLD_MS,
  PERSON_TOOLS,
  WAIT_DELAY_MS,
  activityFor,
  appendThought,
  classifyCall,
  classifyPartial,
  endOf,
  estimatePrompt,
  isJobOver,
  isSameShown,
  isUrgent,
  jobStarted,
  jobStopped,
  nextChange,
  noteOf,
  partialField,
  readEstimate,
  stepUpdate,
} from './activity'
import type { Facts, JobStart, Shown, Work } from './activity'
import { DEFAULT_LOOK, lookOf } from './look'
import type { Look } from './look'
import { FACE_TEXT, HEAD, bandLabel, bubbleOf, headSvg, jobBlocks, jobExtra, jobSentence, legendOf, paneLayout, sceneAlt, sceneCells, sceneSvg } from './draw'

export const PANE = 'companion'
export const PANE_TITLE = 'Companion'

/** The bubble's text is written at most this often: each write redraws the pane. */
export const FLUSH_MS = 500
/** A tool call's streaming input is read this far, for its file, its command and the library it imports. */
export const INPUT_CHARS = 8_000
/** A call whose telling field has not arrived after this much input shows by its name alone. */
const INPUT_WAIT_CHARS = 400
/** The files remembered as talking to a warehouse: the oldest is dropped past this many. */
const MAX_SCRIPTS = 64

export const IDLE: Now = { activity: 'idle', label: 'Ready when you are', badges: [], isThinking: false, since: 0 }

const now = atom({ plugin: 'companion', key: 'now' } as const, IDLE, { shape: 'now-1' })
const thought = atom({ plugin: 'companion', key: 'thought' } as const, '')
const beat = atom({ plugin: 'companion', key: 'beat' } as const, 0)
const isHushed = atom({ plugin: 'companion', key: 'isHushed' } as const, false)
const jobsState = atom({ plugin: 'companion', key: 'jobs' } as const, [] as Job[], { shape: 'jobs-1' })

/** The reply Haiku is held to. The prompt asks for the same shape in words, in case the schema is dropped. */
const ESTIMATE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    minutes: { anyOf: [{ type: 'number' }, { type: 'null' }] },
    rationale: { type: 'string' },
  },
  required: ['minutes', 'rationale'],
}

/** The field of a tool's input that says what the call is about: the companion waits for it before it shows the call. */
const TELLING_FIELD: Readonly<Record<string, string>> = {
  Write: 'file_path',
  Edit: 'file_path',
  MultiEdit: 'file_path',
  NotebookEdit: 'notebook_path',
  Read: 'file_path',
  Bash: 'command',
  PowerShell: 'command',
  WebFetch: 'url',
  Agent: 'description',
  Task: 'description',
}

type Ask = { since: number; agentId: string | undefined; label: string }

/** What the state's `thought` holds before this load has written it. */
const UNWRITTEN = '\u0000'

/**
 * What the session is doing, in memory: a reload starts it over, and the next event refills it.
 * Only the main loop's work is here; of a subagent, only that it runs.
 */
/** A job in memory. `detail` is the fact for the one question, dropped once that question is sent. `runId` finds a workflow's later agents. Neither is written to the state. */
type LiveJob = {
  id: string
  name: string
  update: string
  since: number
  stopAt?: number
  estimate: JobEstimate
  detail?: string
  runId?: string
}

type Memory = {
  /** The `thoughts` option: false keeps the thinking out of the state altogether. */
  readonly isShowingThoughts: boolean
  /** The `estimate` option: false never asks how long a job has left. */
  readonly isEstimating: boolean
  busy: boolean
  phase: Facts['phase']
  call: { work: Work; at: number } | undefined
  /** The main loop's tool calls under way. */
  readonly running: Set<object>
  streak: number
  hasResult: boolean
  doneAt: number | undefined
  oopsAt: number | undefined
  /** Open asks, by tool call. */
  readonly pending: Map<string, Ask>
  /** The tool calls under way, by id: whether each was allowed and began to run. */
  readonly calls: Map<string, { hasRun: boolean }>
  /** Running subagents, by id: when each was last heard from. */
  readonly agents: Map<string, number>
  /** Files this session wrote whose code talks to a warehouse, by base name. */
  readonly scripts: Map<string, Database>
  /** The main loop's thinking in the step under way. */
  tail: string
  /** The state does not hold the thinking in memory yet. */
  isTailDirty: boolean
  /** The next pass writes it, whatever the time. */
  isFlushDue: boolean
  flushedAt: number
  /** The thinking the state holds. */
  flushed: string
  /** The pane's Hide thoughts button, or `/companion hide`. */
  hushed: boolean
  /** What was last written, and when. */
  shown: Shown | undefined
  shownAt: number
  /** When the activity that shows began. */
  since: number
  beatShown: number
  /** The one pending timer, and when it fires. */
  timer: Timer | undefined
  wakeAt: number | undefined
  isRefreshing: boolean
  isAgain: boolean
  /** Background work still running, oldest first. A reload starts this empty and does not ask again. */
  jobs: LiveJob[]
  /** The colours this session's companion wears, from the session id; session-pulse's board draws the same. */
  look: Look
  /** The jobs last written, so an unchanged list is not written again. */
  jobsJson: string
  /** When the row and the pane next look at a running job's age. */
  jobsPoke: number
}

function newMemory(isShowingThoughts: boolean, isEstimating: boolean): Memory {
  return {
    isShowingThoughts,
    isEstimating,
    busy: false,
    phase: undefined,
    call: undefined,
    running: new Set(),
    streak: 0,
    hasResult: false,
    doneAt: undefined,
    oopsAt: undefined,
    pending: new Map(),
    calls: new Map(),
    agents: new Map(),
    scripts: new Map(),
    tail: '',
    isTailDirty: false,
    isFlushDue: false,
    flushedAt: 0,
    flushed: UNWRITTEN,
    hushed: false,
    shown: undefined,
    shownAt: 0,
    since: 0,
    beatShown: -1,
    timer: undefined,
    wakeAt: undefined,
    isRefreshing: false,
    isAgain: false,
    jobs: [],
    look: DEFAULT_LOOK,
    jobsJson: '',
    jobsPoke: Number.POSITIVE_INFINITY,
  }
}

function factsAt(m: Memory, at: number): Facts {
  for (const [id, seen] of m.agents) if (at - seen > AGENT_STALE_MS) m.agents.delete(id)
  let oldest: Ask | undefined
  for (const ask of m.pending.values()) if (oldest === undefined || ask.since < oldest.since) oldest = ask
  const sentence = jobSentence(m.jobs.map(viewOf), at)

  return {
    busy: m.busy,
    streak: m.streak,
    hasResult: m.hasResult,
    helpers: m.agents.size,
    ...(m.phase === undefined ? {} : { phase: m.phase }),
    ...(m.call === undefined ? {} : { call: { ...m.call, isRunning: m.running.size > 0 } }),
    ...(oldest === undefined ? {} : { waiting: { since: oldest.since, label: oldest.label } }),
    ...(m.doneAt === undefined ? {} : { doneAt: m.doneAt }),
    ...(m.oopsAt === undefined ? {} : { oopsAt: m.oopsAt }),
    ...(sentence === undefined ? {} : { job: sentence }),
  }
}

function stopTimer(m: Memory): void {
  m.timer?.cancel()
  m.timer = undefined
  m.wakeAt = undefined
}

/** Sets the one timer for `wake`, unless it already fires sooner. */
function arm($: EngineInterface, m: Memory, wake: number, at: number): void {
  if (m.timer !== undefined && m.wakeAt !== undefined && m.wakeAt > at && m.wakeAt <= wake) return
  stopTimer(m)
  m.wakeAt = wake
  const mine: Timer = $.clock.after(Math.max(1, wake - at), () => {
    if (m.timer === mine) {
      m.timer = undefined
      m.wakeAt = undefined
    }
    void settle($, m)
  })
  m.timer = mine
}

// One pass: what shows, the bubble's text, the seconds counter, and the next wake.
async function pass($: EngineInterface, m: Memory): Promise<void> {
  const at = await $.clock.now()
  const facts = factsAt(m, at)
  const want = activityFor(facts, at)
  let wake = nextChange(facts, at)
  const sooner = (time: number): void => {
    wake = wake === undefined ? time : Math.min(wake, time)
  }
  if (m.shown === undefined || !isSameShown(want, m.shown)) {
    if (isUrgent(m.shown?.activity, want.activity) || at - m.shownAt >= HOLD_MS) {
      // A sentence that only grew more exact is the same activity: its clock runs on.
      if (m.shown === undefined || m.shown.activity !== want.activity || m.shown.isThinking !== want.isThinking) m.since = at
      m.shown = want
      m.shownAt = at
      const since = m.since
      await update($, now, () => ({ ...want, since }))
    } else sooner(m.shownAt + HOLD_MS)
  }
  if (m.isTailDirty) {
    if (m.isFlushDue || at - m.flushedAt >= FLUSH_MS) {
      m.isTailDirty = false
      m.isFlushDue = false
      m.flushedAt = at
      const text = m.isShowingThoughts && !m.hushed ? m.tail : ''
      if (text !== m.flushed) {
        m.flushed = text
        await update($, thought, () => text)
      }
    } else sooner(m.flushedAt + FLUSH_MS)
  }
  // With no thinking to show, the bubble counts the seconds instead.
  if (m.shown?.isThinking === true && (m.flushed === '' || m.flushed === UNWRITTEN)) {
    const seconds = Math.max(0, Math.floor((at - m.since) / 1000))
    if (seconds !== m.beatShown) {
      m.beatShown = seconds
      await update($, beat, () => seconds)
    }
    sooner(m.since + (seconds + 1) * 1000)
  }
  // Ages and the time left move while a job runs, on the same one timer.
  if (m.jobs.length > 0) {
    if (at >= m.jobsPoke) {
      m.jobsPoke = at + AGE_MS
      await writeJobs($, m, true)
    }
    sooner(m.jobsPoke)
  }
  if (wake !== undefined) arm($, m, wake, at)
}

// Passes never overlap: one asked for while another runs follows it.
async function refresh($: EngineInterface, m: Memory): Promise<void> {
  if (m.isRefreshing) {
    m.isAgain = true

    return
  }
  m.isRefreshing = true
  try {
    do {
      m.isAgain = false
      await pass($, m)
    } while (m.isAgain)
  } finally {
    m.isRefreshing = false
  }
}

// A failed refresh must never fail the event or the stream it rode on.
async function settle($: EngineInterface, m: Memory): Promise<void> {
  await refresh($, m).catch(() => {})
}

/** The thinking in memory goes to the state at the next pass, whatever the time. */
function flushNow(m: Memory): void {
  m.isTailDirty = true
  m.isFlushDue = true
}

function dropMainAsks(m: Memory): void {
  for (const [id, ask] of m.pending) if (ask.agentId === undefined) m.pending.delete(id)
}

/** A tool call came back, whatever became of it: its ask is over. */
function close(m: Memory, id: string | undefined): void {
  if (id === undefined) return
  m.calls.delete(id)
  m.pending.delete(id)
}

/** The main loop is between turns: nothing of its last turn is left, the thinking least of all. */
function rest(m: Memory): void {
  m.busy = false
  m.phase = undefined
  m.call = undefined
  m.running.clear()
  m.streak = 0
  m.hasResult = false
  dropMainAsks(m)
  m.tail = ''
  flushNow(m)
}

async function openPane($: EngineInterface): Promise<void> {
  try {
    await $.ui.open({ id: PANE, title: PANE_TITLE })
  } catch {
    // The row above the prompt still shows.
  }
}

async function hush($: EngineInterface, m: Memory, isOn: boolean): Promise<void> {
  m.hushed = isOn
  await update($, isHushed, () => isOn)
  flushNow(m)
  await settle($, m)
}

/** How a tool call being written last showed. */
type Block = { name: string; json: string; label: string; badges: string }

/** A tool call's input as far as it has streamed: once it says what the call is about, the call shows. True when what shows changed. */
function prepare(m: Memory, block: Block, isPreparing: boolean): Work | undefined {
  const field = TELLING_FIELD[block.name]
  const isTold = field === undefined || block.json.length >= INPUT_WAIT_CHARS || partialField(block.json, field) !== undefined
  if (!isTold) return undefined
  const work = classifyPartial(block.name, block.json, m.scripts)
  const badges = [work.language, work.database].join()
  if (isPreparing && work.label === block.label && badges === block.badges) return undefined
  block.label = work.label
  block.badges = badges

  return work
}

function viewOf(job: LiveJob): Job {
  return {
    id: job.id,
    name: job.name,
    update: job.update,
    since: job.since,
    estimate: job.estimate,
    ...(job.stopAt === undefined ? {} : { stopAt: job.stopAt }),
  }
}

/** Writes the jobs when they changed. A forced write redraws the row and the pane even when the list is the same. */
async function writeJobs($: EngineInterface, m: Memory, force = false): Promise<void> {
  const json = JSON.stringify(m.jobs.map(viewOf))
  if (!force && json === m.jobsJson) return
  m.jobsJson = json
  await update($, jobsState, () => m.jobs.map(viewOf))
}

function clearJobs(m: Memory): void {
  m.jobs = []
  m.jobsPoke = Number.POSITIVE_INFINITY
}

function pokeJobs(m: Memory, at: number): void {
  if (m.jobs.length === 0) m.jobsPoke = Number.POSITIVE_INFINITY
  else if (!Number.isFinite(m.jobsPoke)) m.jobsPoke = at + AGE_MS
}

function rememberJob(m: Memory, started: JobStart, at: number): void {
  const job: LiveJob = {
    id: started.id,
    name: started.name,
    update: '',
    since: at,
    estimate: m.isEstimating ? { status: 'asking' } : { status: 'none' },
    ...(started.stopInMs === undefined ? {} : { stopAt: at + started.stopInMs }),
    ...(started.runId === undefined ? {} : { runId: started.runId }),
    ...(m.isEstimating && started.detail !== '' ? { detail: started.detail } : {}),
  }
  m.jobs = [...m.jobs.filter(one => one.id !== job.id), job]
  pokeJobs(m, at)
}

function forgetJob(m: Memory, id: string, at: number): boolean {
  if (!m.jobs.some(job => job.id === id)) return false
  m.jobs = m.jobs.filter(job => job.id !== id)
  pokeJobs(m, at)

  return true
}

/**
 * Asks Haiku once how long this job has left. It does not hold up the tool call that started the
 * job: the caller does not await it. A failure leaves `no estimate`, and no larger model is asked.
 */
async function askEstimate($: EngineInterface, m: Memory, id: string): Promise<void> {
  const job = m.jobs.find(one => one.id === id)
  if (job === undefined || job.estimate.status !== 'asking') return
  const since = job.since
  const prompt = estimatePrompt(job.name, job.detail ?? '')
  job.detail = undefined
  let read: ReturnType<typeof readEstimate> = 'none'
  try {
    const reply = await $.model.complete({
      model: 'haiku',
      effort: 'low',
      maxTokens: 200,
      timeoutMs: 8000,
      schema: ESTIMATE_SCHEMA,
      prompt,
    })
    if (reply.isAnswered) read = readEstimate(reply.text)
  } catch {
    read = 'none'
  }
  const current = m.jobs.find(one => one.id === id)
  if (current === undefined || current.since !== since || current.estimate.status !== 'asking') return
  const at = await $.clock.now().catch(() => current.since)
  current.estimate = read === 'none' ? { status: 'none' } : { status: 'guess', minutes: read.minutes, rationale: read.rationale, at }
  await writeJobs($, m).catch(() => {})
  await settle($, m)
}

export const register: Register = (on, options) => {
  // Any value but `show` hides the thinking: a mistyped option must not put it on a shared screen.
  // (The manifest gives this option no list of values for that reason: the engine reads a value
  // outside a list as the default, which here is `show`.)
  // `estimate` is the same: only `on` asks. Any other value, a mistype included, sends nothing.
  const m = newMemory(
    String(options['thoughts'] ?? 'show').trim().toLowerCase() === 'show',
    String(options['estimate'] ?? 'on').trim().toLowerCase() === 'on',
  )
  const isOpeningAtStart = (options['openAtStart'] ?? 'on') === 'on'

  on('session.start', async ($, e, next) => {
    // A second start in this environment: the timer of the first must not fire into it.
    stopTimer(m)
    try {
      await $.command.register({
        name: 'companion',
        description: 'Open the companion pane, or: /companion hide | show (the thinking in the thought bubble, for this session)',
      })
    } catch {
      // The row and the pane work without the command.
    }
    // No turn runs at a start or a reload: what an earlier load left in the state is over.
    m.doneAt = undefined
    m.oopsAt = undefined
    m.pending.clear()
    m.calls.clear()
    m.agents.clear()
    rest(m)
    clearJobs(m)
    m.shown = undefined
    m.flushed = UNWRITTEN
    m.hushed = await read($, isHushed).catch(() => false)
    // The id is only hashed, to pick the colours; it is kept nowhere.
    m.look = lookOf(await $.session.id().catch(() => undefined))
    await writeJobs($, m)
    await settle($, m)
    if (isOpeningAtStart && e.isInteractive) void openPane($)

    return next(e)
  })

  on('session.end', async ($, e, next) => {
    // The thinking does not outlive the session in its state, and no timer outlives the session.
    m.doneAt = undefined
    m.oopsAt = undefined
    m.pending.clear()
    m.agents.clear()
    rest(m)
    clearJobs(m)
    await writeJobs($, m)
    await settle($, m)
    stopTimer(m)

    return next(e)
  })

  on('command.run', { command: 'companion' }, async ($, e) => {
    const asked = e.args.trim().toLowerCase()
    if (asked === 'hide' || asked === 'show') {
      if (!m.isShowingThoughts) return { text: 'The thinking is hidden by the mod\'s "thoughts" option. Set it to "show" in /config to see it.' }
      await hush($, m, asked === 'hide')

      return { text: asked === 'hide' ? 'The thought bubble now only says that Claude is thinking.' : 'The thought bubble shows the thinking again.' }
    }
    if (asked !== '') return { text: 'Usage: /companion (opens the pane), /companion hide, /companion show' }
    const opened = await $.ui.open({ id: PANE, title: PANE_TITLE })

    return { text: opened.isPlaced ? 'Companion opened.' : 'The companion pane is waiting for room: widen the window, or press the Companion button.' }
  })

  on('turn.start', async ($, e, next) => {
    try {
      const at = await $.clock.now()
      if (e.agentId !== undefined) {
        m.agents.set(e.agentId, at)
      } else {
        rest(m)
        m.busy = true
        m.doneAt = undefined
        m.oopsAt = undefined
      }
      await settle($, m)
    } catch {
      // The turn goes on unseen.
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    try {
      const at = await $.clock.now()
      if (e.agentId !== undefined) {
        m.agents.delete(e.agentId)
        for (const [id, ask] of m.pending) if (ask.agentId === e.agentId) m.pending.delete(id)
      } else {
        const end = endOf(e.reason, e.isAborted)
        rest(m)
        m.doneAt = end === 'done' ? at : undefined
        m.oopsAt = end === 'oops' ? at : undefined
      }
      await settle($, m)
    } catch {
      // The turn's end passes on unseen.
    }

    return next(e)
  })

  // The model's stream, as it arrives. Only the main loop's is read; a subagent's passes through.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined) return yield* next(e)
    try {
      const at = await $.clock.now()
      m.busy = true
      m.phase = { kind: 'thinking', at }
      m.tail = ''
      flushNow(m)
      await settle($, m)
    } catch {
      // The step goes on unseen.
    }
    let kind: 'thinking' | 'answering' | 'preparing' = 'thinking'
    /** The tool calls being written in this step, by block. */
    const blocks = new Map<number, Block>()

    for await (const chunk of next(e)) {
      try {
        if (chunk.kind === 'thinking') {
          if (chunk.text !== '') {
            m.tail = appendThought(m.tail, chunk.text)
            // One pass is asked for; the chunks that follow it ride on the timer it sets.
            if (!m.isTailDirty) {
              m.isTailDirty = true
              void settle($, m)
            }
          }
          if (kind !== 'thinking') {
            kind = 'thinking'
            m.phase = { kind: 'thinking', at: await $.clock.now() }
            await settle($, m)
          }
        } else if (chunk.kind === 'text') {
          if (kind !== 'answering' && chunk.text.trim() !== '') {
            kind = 'answering'
            m.phase = { kind: 'answering', at: await $.clock.now() }
            flushNow(m)
            await settle($, m)
          }
        } else if (chunk.kind === 'tool' || chunk.kind === 'input') {
          let block = blocks.get(chunk.index)
          if (chunk.kind === 'tool') {
            block = { name: chunk.name, json: '', label: '', badges: '' }
            blocks.set(chunk.index, block)
          } else if (block !== undefined && block.json.length < INPUT_CHARS) {
            block.json = (block.json + chunk.json).slice(0, INPUT_CHARS)
          } else block = undefined
          const work = block === undefined ? undefined : prepare(m, block, kind === 'preparing')
          if (work !== undefined) {
            // The call being written keeps its time while its sentence grows more exact.
            const at = kind === 'preparing' && m.phase !== undefined ? m.phase.at : await $.clock.now()
            kind = 'preparing'
            m.phase = { kind: 'preparing', at, work }
            flushNow(m)
            await settle($, m)
          }
        }
      } catch {
        // The stream goes on unseen.
      }
      yield chunk
    }
    flushNow(m)
    await settle($, m)
  })

  on('tool.call', async ($, e, next) => {
    const at = await $.clock.now()
    const id = e.tool_use_id
    const isMain = e.agentId === undefined
    const token = {}
    let work: Work | undefined
    if (e.agentId !== undefined) {
      m.agents.set(e.agentId, at)
    } else {
      // A call means a turn runs, also after a reload that lost its start.
      m.busy = true
      work = classifyCall(e as unknown as Readonly<Record<string, unknown>> & { tool: string }, m.scripts)
      if (work.script !== undefined && work.database !== undefined) {
        m.scripts.delete(work.script)
        m.scripts.set(work.script, work.database)
        const oldest = m.scripts.keys().next().value
        if (m.scripts.size > MAX_SCRIPTS && oldest !== undefined) m.scripts.delete(oldest)
      }
      m.streak = work.isReadOnly ? m.streak + 1 : 0
      m.hasResult = false
      m.call = { work, at }
      m.running.add(token)
    }
    if (id !== undefined) m.calls.set(id, { hasRun: false })
    // A question or a plan to approve waits on the person from the start.
    if (id !== undefined && PERSON_TOOLS.has(e.tool)) {
      m.pending.set(id, { since: at - WAIT_DELAY_MS, agentId: e.agentId, label: work?.label ?? 'Waiting on you: a helper has a question' })
    }
    await settle($, m)
    let out: ToolCallResult | undefined
    try {
      out = await next(e)

      return out
    } finally {
      if (isMain) {
        m.running.delete(token)
        // A refused call comes back here too: only a call that ran leaves a result to think about.
        const hasRun = id === undefined || m.calls.get(id)?.hasRun === true
        if (work?.isResult === true && hasRun && out !== undefined && out.deny === undefined) m.hasResult = true
        const input = e as unknown as Readonly<Record<string, unknown>>
        const when = await $.clock.now()
        const stopped = jobStopped(e.tool, input)
        let jobsChanged = false
        if (stopped !== undefined) jobsChanged = forgetJob(m, stopped, when)
        if (out !== undefined && out.deny === undefined) {
          const started = jobStarted(e.tool, input, out.result, m.scripts)
          if (started !== undefined) {
            rememberJob(m, started, when)
            jobsChanged = true
            // The question goes out beside the result, and the result does not wait for it.
            if (m.isEstimating) void askEstimate($, m, started.id)
          }
        }
        if (jobsChanged) await writeJobs($, m)
      }
      close(m, id)
      await settle($, m)
    }
  }).catch(async ($, e, next) => {
    // The hook above failed. The call goes on, and its ask must still end with it.
    try {
      return await next(e)
    } finally {
      m.running.clear()
      close(m, e.tool_use_id)
      await settle($, m)
    }
  })

  // An `ask` verdict puts the call to the person (or to the auto-mode classifier, which answers
  // inside WAIT_DELAY_MS). The verdict passes on unchanged.
  on('tool.check', async ($, e, next) => {
    const verdict = await next(e)
    const id = e.tool_use_id
    if (verdict.decision === 'ask' && id !== undefined && !m.pending.has(id)) {
      const label =
        e.agentId === undefined
          ? classifyCall({ ...(e.input as Record<string, unknown>), tool: e.tool }, m.scripts).label
          : 'A helper is waiting for your OK'
      m.pending.set(id, { since: await $.clock.now(), agentId: e.agentId, label })
      await settle($, m)
    }

    return verdict
  }).catch(($, e, next) => next(e))

  // A workflow agent names the step it is. The spawn itself is not changed.
  on('agent.spawn', async ($, e, next) => {
    try {
      const runId = e.workflow?.runId
      if (runId !== undefined) {
        const job = m.jobs.find(one => one.runId === runId)
        const update = stepUpdate(e.description, e.workflow?.agentIndex)
        if (job !== undefined && update !== '' && update !== job.update) {
          job.update = update
          await writeJobs($, m)
          await settle($, m)
        }
      }
    } catch {
      // The spawn goes on unseen.
    }

    return next(e)
  }).catch(($, e, next) => next(e))

  // A call that was allowed is about to run: whoever was asked has answered, so the waiting ends
  // here and not when the tool is done. A question to the person is its own run, and stays open.
  on('tool.run', async ($, e, next) => {
    const id = e.tool_use_id
    const known = id === undefined ? undefined : m.calls.get(id)
    if (known !== undefined) known.hasRun = true
    if (id !== undefined && !PERSON_TOOLS.has(e.tool) && m.pending.delete(id)) await settle($, m)

    return next(e)
  }).catch(($, e, next) => next(e))

  // A background task's notification is its latest update, or its end. The row itself is not changed.
  // A render may not write state, so the note is kept in memory and published once the draw has returned.
  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    try {
      const task = e.props.origin.kind === 'task-notification' ? e.props.task : undefined
      const id = task?.id
      const job = id === undefined ? undefined : m.jobs.find(one => one.id === id)
      if (job !== undefined && id !== undefined) {
        let changed = false
        if (isJobOver(task?.status)) changed = forgetJob(m, id, 0)
        else {
          const note = noteOf(e.props.text)
          if (note !== '' && note !== job.update) {
            job.update = note
            changed = true
          }
        }
        // Publish on the one timer, once this draw has returned: a render may not write state.
        if (changed) {
          m.jobsPoke = 0
          arm($, m, 1, 0)
        }
      }
    } catch {
      // The row goes on unseen.
    }

    return next(e)
  })

  // The row above the prompt: a face, one sentence, and the button that opens the pane.
  // While the main session is busy and a job runs, a second line names the job.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const below = await next(e)
    if (e.props.hasSurvey) return below
    const what = await read($, now)
    const jobs = await read($, jobsState)
    const at = jobs.length === 0 ? 0 : await $.clock.now()
    const extra = jobExtra(jobs, at, what.label)
    const { Box, Text, Button } = $.ui.resolve(e)
    const isWaiting = what.activity === 'waiting'
    let face
    if (e.surface === 'terminal') {
      face = <Text color={isWaiting ? 'warning' : 'claude'}>{FACE_TEXT[what.activity]}</Text>
    } else {
      const { Svg } = $.ui.resolve(e)
      face = <Svg key="companion-face" source={headSvg(what.activity, m.look)} alt={FACE_TEXT[what.activity]} width={HEAD.width * HEAD.scale} height={HEAD.height * HEAD.scale} />
    }

    return (
      <Box flexDirection="column">
        {below}
        <Box key="companion-band" flexDirection="row" alignItems="center" columnGap={1}>
          {face}
          <Text bold={isWaiting} dimColor={what.activity === 'idle'} wrap="truncate-end">
            {bandLabel(what.label, e.props.bodyColumns)}
          </Text>
          <Button key="companion" label="Companion" onPress={() => void openPane($)} />
        </Box>
        {extra === undefined ? null : (
          <Text key="companion-jobs" dimColor wrap="truncate-end">
            {bandLabel(extra, e.props.bodyColumns)}
          </Text>
        )}
      </Box>
    )
  })

  // The pane: the character at its desk, the thought bubble, and what the badges stand for.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const what = await read($, now)
    const text = await read($, thought)
    const hushed = await read($, isHushed)
    const jobs = await read($, jobsState)
    const at = jobs.length === 0 ? 0 : await $.clock.now()
    const listed = jobBlocks(jobs, at)
    // The seconds are read only while they count: a tick then redraws the pane, and only then.
    const seconds = what.isThinking && text === '' ? await read($, beat) : 0
    const layout = paneLayout(e.props.bodyColumns)
    const bubble = bubbleOf(what, text, { layout, seconds, isHidden: !m.isShowingThoughts || hushed })
    const legend = legendOf(what.badges)
    const isWaiting = what.activity === 'waiting'

    let picture
    if (e.surface === 'terminal') {
      const { Raster } = $.ui.resolve(e)
      const frame = sceneCells(what, m.look)
      picture = <Raster key="scene" columns={frame.columns} rows={frame.rows} cells={frame.cells} />
    } else {
      // An image, not an interactive frame: its two frames still take turns in it, and a new
      // picture replaces the old one in place.
      const { Svg } = $.ui.resolve(e)
      picture = <Svg key="scene" source={sceneSvg(what, m.look)} alt={sceneAlt(what)} />
    }

    return (
      <Box flexDirection="column" rowGap={1}>
        <Box key="stage" flexDirection={layout.isBeside ? 'row' : 'column'} columnGap={2} rowGap={1} alignItems="flex-start">
          <Box flexShrink={0}>{picture}</Box>
          {bubble === undefined ? null : (
            <Box key="bubble" flexDirection="column" borderStyle="round" borderDimColor paddingX={1} flexShrink={1}>
              <Text key="bubble-title" bold>
                {bubble.title}
              </Text>
              {bubble.lines.map((line, i) => (
                <Text key={`thought-${i}`} italic dimColor={!what.isThinking}>
                  {line}
                </Text>
              ))}
            </Box>
          )}
        </Box>
        <Box key="caption" flexDirection="column">
          <Text key="label" bold color={isWaiting ? 'warning' : undefined} wrap="wrap">
            {what.label}
          </Text>
          {legend === '' ? null : (
            <Text key="legend" dimColor wrap="wrap">
              On screen: {legend}
            </Text>
          )}
        </Box>
        {listed.blocks.length === 0 ? null : (
          <Box key="jobs" flexDirection="column" rowGap={1}>
            {listed.blocks.map(block => (
              <Box key={`job-${block.id}`} flexDirection="column">
                {block.lines.map((line, i) => (
                  <Text key={`job-${block.id}-${i}`} bold={i === 0} dimColor={i > 0} wrap="wrap">
                    {line}
                  </Text>
                ))}
              </Box>
            ))}
            {listed.more === 0 ? null : (
              <Text key="jobs-more" dimColor wrap="wrap">
                {`and ${listed.more} more`}
              </Text>
            )}
          </Box>
        )}
        {m.isShowingThoughts ? (
          <Button key="thoughts" label={hushed ? 'Show thoughts' : 'Hide thoughts'} onPress={() => hush($, m, !hushed)} />
        ) : (
          <Text key="thoughts-off" dimColor>
            Thoughts are hidden by this mod's "thoughts" option.
          </Text>
        )}
      </Box>
    )
  })
}
