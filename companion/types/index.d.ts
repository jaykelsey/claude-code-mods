/** What the companion shows the session doing. */
export type Activity =
  | 'idle'
  | 'working'
  | 'thinking'
  | 'analyzing'
  | 'writing'
  | 'querying'
  | 'reading'
  | 'searching'
  | 'browsing'
  | 'running'
  | 'answering'
  | 'delegating'
  | 'waiting'
  | 'done'
  | 'oops'

/** The language of the code being written or run. `code` is any other programming language. */
export type Language = 'python' | 'javascript' | 'typescript' | 'sql' | 'shell' | 'code'

/** Where a query goes. `database` is any other database. */
export type Database = 'snowflake' | 'bigquery' | 'database'

/** A small icon beside the character. */
export type Badge = Language | Database

/** How long a background job has left, as Haiku answered it once, or that no answer came. */
export type JobEstimate =
  | { readonly status: 'asking' }
  | { readonly status: 'none' }
  | { readonly status: 'guess'; readonly minutes: number; readonly rationale: string; readonly at: number }

/** One background command, monitor or workflow that is still running. */
export type Job = {
  readonly id: string
  readonly name: string
  /** The latest fact the engine sent. Empty when none has arrived. */
  readonly update: string
  /** When it started, in clock milliseconds. */
  readonly since: number
  /** When the engine will kill it, if the call said. */
  readonly stopAt?: number
  readonly estimate: JobEstimate
}

/** What the row above the prompt and the pane draw. */
export type Now = {
  activity: Activity
  /** One plain sentence, such as "Writing Python: report.py". */
  label: string
  badges: Badge[]
  /** The model is thinking now: the thought bubble shows. */
  isThinking: boolean
  /** When this activity began, in clock milliseconds. */
  since: number
}

declare module 'claude-code' {
  interface PluginState {
    companion: {
      /** Tagged with a shape: a value an earlier version stored is declined, not misread. */
      now: Shaped<Now>
      /** The last lines of the main session's thinking in the running turn; empty between turns and while thoughts are hidden. */
      thought: string
      /** Whole seconds the current activity has run, counted only while the bubble has no thinking text to show. */
      beat: number
      /** The pane's Hide thoughts button, for this session. */
      isHushed: boolean
      /** Background jobs still running. A reload replaces it with an empty list and does not ask again. */
      jobs: Shaped<Job[]>
    }
  }
}
