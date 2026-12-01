// Which scene Clawd shows, from what the session is doing. Pure code: no `$`.

import type { Scene } from '../types'
import { DONE_MS } from './scene'

/** A tool's last use counts this long while the main turn runs. */
export const TOOL_FRESH_MS = 20_000
/** An `ask` verdict shows as "waiting" only after this long (an auto-mode classifier answers sooner). */
export const WAIT_DELAY_MS = 1_500
/** After the party Clawd relaxes this long, then idles. */
export const RELAX_MS = 4 * 60_000
/** After this long with nothing going on (counted from the end of relaxing, after a party) Clawd sleeps. */
export const SLEEP_AFTER_MS = 20 * 60_000
/** A reaction (cheer, facepalm, commit) shows this long after its command ended. */
export const REACT_MS = 5_000
/** After a turn that ended in an error or a refusal Clawd slumps this long, then idles. */
export const OOPS_MS = 8_000
/** Scenes inside one turn change at most this often: each change redraws the whole band. */
export const HOLD_MS = 4_000
/** A subagent with no turn or tool call for this long is taken to have ended. */
export const AGENT_STALE_MS = 15 * 60_000
/** From this share of the compaction point on, the context is heavy: Clawd works under a backpack. */
export const HEAVY_AT = 0.85
/** Below this share of the last known compaction point, the point is not read again. */
export const POINT_GATE = 0.5

/** Tools that always wait on the person. */
export const PERSON_TOOLS: ReadonlySet<string> = new Set(['AskUserQuestion', 'ExitPlanMode'])

export type ToolScene = 'read' | 'terminal' | 'write' | 'web' | 'delegate' | 'working'

/** The scene a main-loop tool call shows. */
export function toolScene(tool: string): ToolScene {
  if (['Read', 'Grep', 'Glob', 'LS', 'NotebookRead'].includes(tool)) return 'read'
  if (['Bash', 'BashOutput', 'KillShell', 'Monitor', 'PowerShell'].includes(tool)) return 'terminal'
  if (['Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(tool)) return 'write'
  if (['WebFetch', 'WebSearch'].includes(tool) || /^mcp__.*(browser|chrome)/i.test(tool)) return 'web'
  if (tool === 'Agent' || tool === 'Task') return 'delegate'

  return 'working'
}

// ---------- reactions: a test run that passed or failed, a commit that landed ----------

/** A short scene after a main-loop Bash command. */
export type Reaction = 'cheer' | 'facepalm' | 'commit'

type Command = { text: string; then: string }

/**
 * A shell line as its commands, each with the operator after it: `&&`, `||`, `|`, `&`, `;` (a new
 * line too), or '' for the command the line ends with. Text in quotes stays whole, and the `&` of
 * a redirect (`2>&1`, `&>`) is no operator.
 */
export function commandsOf(line: string): Command[] {
  const out: Command[] = []
  let text = ''
  let quote = ''
  const cut = (then: string): void => {
    const trimmed = text.trim()
    text = ''
    if (trimmed !== '') out.push({ text: trimmed, then })
  }
  for (let i = 0; i < line.length; i++) {
    const c = line[i] as string
    const two = line.slice(i, i + 2)
    if (quote !== '') {
      if (c === '\\' && quote === '"') text += c + (line[++i] ?? '')
      else {
        if (c === quote) quote = ''
        text += c
      }
    } else if (c === '\\') {
      const escaped = line[++i] ?? ''
      text += escaped === '\n' ? ' ' : c + escaped
    } else if (c === '"' || c === "'") {
      quote = c
      text += c
    } else if (two === '&&' || two === '||') {
      cut(two)
      i += 1
    } else if (c === ';' || c === '\n' || c === '|') cut(c === '|' ? '|' : ';')
    else if (c === '&' && !'<>'.includes(line[i - 1] ?? ' ') && line[i + 1] !== '>') cut('&')
    else text += c
  }
  cut('')
  // A `;` or a new line after the last command changes nothing.
  const last = out[out.length - 1]
  if (last !== undefined && last.then === ';') last.then = ''

  return out
}

/** A command as its program sees it: no subshell bracket, variable assignment or `time` in front. */
const bare = (text: string): string => text.replace(/^[({\s]+/, '').replace(/^(\w+=\S*\s+)+/, '').replace(/^(time|command|exec)\s+/, '')

/** Ends a word: `test` and `test:unit`, never `tests` or `test-utils`. */
const END = '(?![\\w-])'

const TEST_RUNS: readonly RegExp[] = [
  `(npm|pnpm|yarn|bun)\\s+(-\\S+\\s+)*(run\\s+)?(test|t)${END}`,
  `((npx|bunx)\\s+|(npm|pnpm|yarn)\\s+(exec\\s+|dlx\\s+)?)?(\\S*/)?(jest|vitest|mocha|ava|playwright\\s+test)${END}`,
  `((python3?|py)\\s+-m\\s+|(uv|poetry|pipenv|hatch)\\s+run\\s+)?(\\S*/)?(pytest|unittest|tox|nox)${END}`,
  `(python3?\\s+)?(\\./)?manage\\.py\\s+test${END}`,
  `cargo\\s+(\\+\\S+\\s+)?(test|nextest)${END}`,
  `(go|deno|dotnet|swift|mix|zig|dart|flutter)\\s+test${END}`,
  `(make|just|rake|gradle|\\./gradlew|mvn|\\./mvnw)\\s+(-\\S+\\s+)*(test|check)${END}`,
  `(bundle\\s+exec\\s+)?rspec${END}`,
  `(\\S*/)?(phpunit|ctest)${END}`,
  // Claude Code's own: `claude plugin test <dir>`, under any name of the binary.
  `\\S+\\s+plugin\\s+test${END}`,
].map(source => new RegExp(`^(${source})`))

/** Whether one command runs a test suite: npm/pnpm/yarn/bun test, jest, vitest, pytest, cargo test, go test, `plugin test` and their kin. */
export function isTestRun(command: string): boolean {
  const text = bare(command)

  return TEST_RUNS.some(run => run.test(text))
}

/** Whether one command is a `git commit` that writes a commit. */
export function isCommit(command: string): boolean {
  const text = bare(command)

  return /^git(\s+(-[cC]\s+\S+|--?[\w-]+(=\S+)?))*\s+commit(?![\w-])/.test(text) && !/\s--dry-run\b/.test(text)
}

/**
 * How a Bash call ended, from what `tool.call` resolved to: `error` when the tool reported one (a
 * command that exits with an error does), `ok` when it ran to its end, undefined when that cannot
 * be told (refused, interrupted, moved to the background).
 */
export function bashOutcome(out: { deny?: unknown; isError?: unknown; result?: unknown }): 'ok' | 'error' | undefined {
  if (out.deny !== undefined) return undefined
  if (out.isError === true) return 'error'
  if (typeof out.result === 'object' && out.result !== null) {
    const record = out.result as Record<string, unknown>
    if (record['interrupted'] === true || record['backgroundTaskId'] !== undefined) return undefined
  }

  return 'ok'
}

/**
 * Clawd's reaction to a Bash line that ended `ok` or in an `error`. The line's status is its last
 * command's. After an `ok`, every command joined to the end by `&&` passed too, and the last test
 * run or commit among them counts. After an `error` only a line that ends in a test run counts.
 * A test run piped into another command (`npm test | tail`) hides its status, so it never counts.
 */
export function reactionTo(line: string, outcome: 'ok' | 'error'): Reaction | undefined {
  const commands = commandsOf(line)
  const last = commands[commands.length - 1]
  if (last === undefined || last.then !== '') return undefined
  if (outcome === 'error') return isTestRun(last.text) ? 'facepalm' : undefined
  for (let i = commands.length - 1; i >= 0; i--) {
    const command = commands[i] as Command
    if (command !== last && command.then !== '&&') break
    if (isCommit(command.text)) return 'commit'
    if (isTestRun(command.text)) return 'cheer'
  }

  return undefined
}

/** Clawd's reaction to a tool call that ran: only a Bash line has one. */
export function reactionOf(
  call: { tool: string; command?: unknown },
  out: { deny?: unknown; isError?: unknown; result?: unknown },
): Reaction | undefined {
  if (call.tool !== 'Bash' || typeof call.command !== 'string') return undefined
  const outcome = bashOutcome(out)

  return outcome === undefined ? undefined : reactionTo(call.command, outcome)
}

// ---------- the context's weight ----------

/** The live context: the tokens of the last response, once there is one, and the model's window. */
export type Load = { tokens?: number; window: number }
/** The compaction point in tokens, and the window it was read for. */
export type Point = { tokens: number; window: number }

/** The compaction point of a usage reading: the auto-compact threshold, else the whole window. */
export function pointOf(context: Load & { breakdown?: { autoCompactThreshold?: number } }): Point {
  const threshold = context.breakdown?.autoCompactThreshold
  const tokens = typeof threshold === 'number' && threshold > 0 ? threshold : context.window

  return { tokens, window: context.window }
}

/** Whether to read the point again: none yet, another window (the model changed), or a load past POINT_GATE of it. */
export function isPointDue(load: Load, point: Point | undefined): boolean {
  if (load.tokens === undefined) return false

  return point === undefined || point.window !== load.window || load.tokens >= POINT_GATE * point.tokens
}

/** Whether the context is close to the compaction point. False while either figure is unknown. */
export function isHeavyLoad(load: Load, point: Point | undefined): boolean {
  return load.tokens !== undefined && point !== undefined && point.tokens > 0 && load.tokens >= HEAVY_AT * point.tokens
}

// ---------- the scene ----------

export type Facts = {
  /** The main loop has a turn running. */
  busy: boolean
  /** The main loop's last tool call in this turn. */
  tool?: { scene: ToolScene; at: number }
  /** The main loop's last reaction in this turn. */
  reaction?: { scene: Reaction; at: number }
  /** When the oldest open `ask` began. */
  waitingSince?: number
  /** Subagents running. */
  agents: number
  /** When the last main turn ended with an answer. */
  doneAt?: number
  /** When the last main turn ended in an error or a refusal. */
  oopsAt?: number
  /** When the session last did anything: a turn's start or end, a tool call, an ask. */
  activeAt?: number
  /** The context is close to the compaction point. */
  isHeavy?: boolean
}

/** How a main turn's end shows: a party after an answer, a slump after an error or a refusal, nothing after an abort. */
export function endOf(reason: string, isAborted: boolean): 'done' | 'oops' | undefined {
  if (isAborted) return undefined
  if (reason === 'answer') return 'done'

  return reason === 'error' || reason === 'refusal' ? 'oops' : undefined
}

/** When idling turns to sleep; undefined while nothing has happened yet. */
function sleepAt(f: Facts): number | undefined {
  const relaxed = f.doneAt === undefined ? -Infinity : f.doneAt + DONE_MS + RELAX_MS
  const from = Math.max(f.activeAt ?? -Infinity, relaxed)

  return from === -Infinity ? undefined : from + SLEEP_AFTER_MS
}

/**
 * The scene for the facts at `now`. The first rule that holds decides:
 * 1. An ask open for WAIT_DELAY_MS: waiting. It wins over everything.
 * 2. In a main turn: a reaction for REACT_MS; then the fresh tool's scene; then delegate while
 *    subagents run; then working, or backpack while the context is heavy.
 * 3. After a main turn: done for DONE_MS, or oops for OOPS_MS; then delegate while subagents run;
 *    then relax for RELAX_MS after a party; then idle; then sleep after SLEEP_AFTER_MS of nothing.
 * A turn's end drops its reaction, so the party plays at once.
 */
export function sceneFor(f: Facts, now: number): Scene {
  if (f.waitingSince !== undefined && now - f.waitingSince >= WAIT_DELAY_MS) return 'waiting'
  if (f.busy) {
    const plain = f.isHeavy === true ? 'backpack' : 'working'
    if (f.reaction !== undefined && now - f.reaction.at < REACT_MS) return f.reaction.scene
    if (f.tool !== undefined && now - f.tool.at < TOOL_FRESH_MS) return f.tool.scene === 'working' ? plain : f.tool.scene

    return f.agents > 0 ? 'delegate' : plain
  }
  if (f.doneAt !== undefined && now - f.doneAt < DONE_MS) return 'done'
  if (f.oopsAt !== undefined && now - f.oopsAt < OOPS_MS) return 'oops'
  if (f.agents > 0) return 'delegate'
  if (f.doneAt !== undefined && now - f.doneAt < DONE_MS + RELAX_MS) return 'relax'
  const sleep = sleepAt(f)

  return sleep !== undefined && now >= sleep ? 'sleep' : 'idle'
}

/** The scenes of a running turn. */
const WORK: ReadonlySet<Scene> = new Set(['working', 'backpack', 'read', 'terminal', 'write', 'web', 'delegate', 'cheer', 'facepalm', 'commit'])

/**
 * A change shown at once; any other waits out HOLD_MS (one tool scene or reaction to the next
 * inside a turn). The plain working scene, with or without the backpack, gives way at once.
 */
export function isUrgent(from: Scene | undefined, to: Scene): boolean {
  return from === undefined || from === 'working' || from === 'backpack' || !WORK.has(from) || !WORK.has(to)
}

/** The soonest time after `now` at which time alone changes the scene, if any. */
export function nextChange(f: Facts, now: number): number | undefined {
  const times: number[] = []
  if (f.waitingSince !== undefined) times.push(f.waitingSince + WAIT_DELAY_MS)
  if (f.busy && f.tool !== undefined) times.push(f.tool.at + TOOL_FRESH_MS)
  if (f.busy && f.reaction !== undefined) times.push(f.reaction.at + REACT_MS)
  if (!f.busy && f.doneAt !== undefined) times.push(f.doneAt + DONE_MS, f.doneAt + DONE_MS + RELAX_MS)
  if (!f.busy && f.oopsAt !== undefined) times.push(f.oopsAt + OOPS_MS)
  const sleep = f.busy ? undefined : sleepAt(f)
  if (sleep !== undefined) times.push(sleep)
  const later = times.filter(t => t > now)

  return later.length === 0 ? undefined : Math.min(...later)
}

/** The clip that goes with a scene as it begins, for those who turned the sounds on. */
export function soundFor(scene: Scene): 'done' | 'needs-you' | undefined {
  if (scene === 'done') return 'done'

  return scene === 'waiting' ? 'needs-you' : undefined
}
