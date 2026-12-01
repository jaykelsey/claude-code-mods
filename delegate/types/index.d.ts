// State contract of delegate: what its hooks write.
// Every value is plain data, so the host can hold it across a hot reload.
// It holds counts, token totals, percentages and brief keys (an agent type, a hash
// of the description and a hash of the prompt). It never holds a prompt, an answer,
// a description or any thinking text.

/** Why a call was refused. Each word is one counter. */
export type DenyKind = 'vague' | 'untagged' | 'nested' | 'live' | 'turn' | 'session'

/**
 * What the hooks counted for one session. The shape counters read the brief as the model sent it.
 * The store keeps one of these per session under `score:<key>` (the newest 30), and a resumed
 * session takes its own back from there.
 */
export type Counts = {
  /** `$.session.usage().startedAt` of the session it counts, 0 until known. */
  key: number
  /** Agents the engine started and this mod counted (forks, teammates and workflow agents are left out). */
  spawns: number
  /**
   * Briefs judged: the ones sent to a built-in agent (general-purpose, Explore, Plan, claude,
   * claude-code-guide, statusline-setup). A retry of a refused brief is not judged a second time.
   */
  checked: number
  /** Of the judged briefs: how many carried each part when the model sent them. */
  tag: number
  scope: number
  done: number
  ret: number
  nospawn: number
  /** Briefs that got the contract footer. */
  footers: number
  denied: Record<DenyKind, number>
  /** Notes sent to the model about a read-heavy run. */
  nudges: number
  /** Main turns that reached the read-heavy line. A subagent's run inside a main turn is not a turn of its own here. */
  triggers: number
  /** Of those turns: the ones whose main loop started an agent before they ended. */
  triggersDelegated: number
  /** Main turns whose main loop started two or more agents. */
  multi: number
  /** Of those turns: the ones whose agents all started within a few seconds of each other. */
  multiParallel: number
  /** Subagent turns that ended on their own with no answer. A stopped turn, an API error and a refusal are not counted. */
  empty: number
  /**
   * Subagent input, cache-write and output tokens. Cache reads are not counted, and neither
   * are the turns of forks, teammates and workflow agents.
   */
  tokens: number
}

/** What the rate-limit windows and the token total last said, and which warnings already showed. */
export type Gate = {
  /** The five-hour window, percent used. */
  five?: number
  /** The seven-day window, percent used. */
  seven?: number
  /** 0 nothing, 1 warning shown, 2 alert shown. Falls back to 0 when the value falls below the warning. */
  fiveLevel: number
  tokenLevel: number
}

/**
 * Keys of briefs that were denied: `<agent type>|<hash of the description>|<hash of the prompt>`, no text.
 * The same prompt sent again goes through, and one task (type and description) is denied twice at most. At most 40.
 */
export type Seen = string[]

/** The person's runtime switch: /delegate on | off. */
export type Control = { on: boolean }

declare module 'claude-code' {
  interface PluginState {
    delegate: {
      counts: Counts
      gate: Gate
      seen: Seen
      control: Control
    }
  }
}
