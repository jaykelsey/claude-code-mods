// What the session is doing, worked out from the tool calls and the model's stream. Pure code: no `$`.
//
// Everything a label can hold comes from here: a file's base name, a program's name and first
// word, an MCP server's and tool's name, a web host, a subagent's short description. Never a
// whole command line, a file's contents or a query's text.

import type { Activity, Badge, Database, Language, Now } from '../types'

/** An `ask` verdict shows as waiting only after this long (an auto-mode classifier answers sooner). */
export const WAIT_DELAY_MS = 1_500
/** Two activities of one turn change at most this often: each change redraws the row above the prompt. */
export const HOLD_MS = 1_500
/** A tool call stays the activity this long after it began, so a call that returns at once is still seen. */
export const STICKY_MS = 1_500
/** After an answer the companion shows "Done" this long, then idles. */
export const DONE_MS = 8_000
/** After a turn that ended in an error or a refusal it shows that this long, then idles. */
export const OOPS_MS = 8_000
/** This many read-only calls in a row count as analyzing. */
export const ANALYZE_AFTER = 3
/** A subagent with no turn or tool call for this long is taken to have ended. */
export const AGENT_STALE_MS = 15 * 60_000
/** The thinking kept in memory: more than any bubble shows. */
export const TAIL_CHARS = 1_200
/** A subject in a label is cut to this many characters. */
export const SUBJECT_CHARS = 40
/** A background job's latest update is cut to this many characters. */
export const UPDATE_CHARS = 80
/** The fact sent with the one time-left question is cut to this many characters. */
export const ASK_CHARS = 400
/** The one sentence that comes back with a time left is cut to this many characters. */
export const RATIONALE_CHARS = 120
/** The pane lists this many background jobs, then says how many more there are. */
export const MAX_JOBS = 8
/** While a background job runs, the row and the pane look again at least this often. */
export const AGE_MS = 30_000

/** Tools that always wait on the person. */
export const PERSON_TOOLS: ReadonlySet<string> = new Set(['AskUserQuestion', 'ExitPlanMode'])

// ---------- languages and databases ----------

const EXTENSIONS: Readonly<Record<string, Language>> = {
  py: 'python', pyi: 'python', pyw: 'python', ipynb: 'python',
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
  sql: 'sql',
  sh: 'shell', bash: 'shell', zsh: 'shell', fish: 'shell',
}

const OTHER_CODE = new Set([
  'c', 'cc', 'cpp', 'cs', 'css', 'dart', 'ex', 'exs', 'go', 'h', 'hpp', 'hs', 'html', 'java', 'jl', 'kt', 'lua', 'm', 'php', 'pl',
  'r', 'rb', 'rs', 'scala', 'scss', 'svelte', 'swift', 'vue', 'zig',
])

/** The last part of a path, on either kind of slash. */
export function baseName(path: string): string {
  return path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? ''
}

/** The language a file holds, by its extension: `code` for a programming language with no badge of its own, undefined for prose and data. */
export function languageOfPath(path: string): Language | undefined {
  const name = baseName(path)
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return undefined
  const ext = name.slice(dot + 1).toLowerCase()

  return EXTENSIONS[ext] ?? (OTHER_CODE.has(ext) ? 'code' : undefined)
}

const DATABASE_IMPORTS: readonly [RegExp, Database][] = [
  [/\bsnowflake\.(connector|snowpark|sqlalchemy)\b|\b(from|import)\s+snowflake\b|['"]snowflake-sdk['"]/, 'snowflake'],
  [/\bgoogle\.cloud\.bigquery\b|\bfrom\s+google\.cloud\s+import\s+[^\n]*\bbigquery\b|['"]@google-cloud\/bigquery['"]/, 'bigquery'],
]

/** The warehouse a piece of Python or JavaScript talks to, told by the client library it imports. The first one named wins. */
export function databaseInCode(text: string): Database | undefined {
  let found: { at: number; database: Database } | undefined
  for (const [pattern, database] of DATABASE_IMPORTS) {
    const at = text.search(pattern)
    if (at >= 0 && (found === undefined || at < found.at)) found = { at, database }
  }

  return found?.database
}

const SQL = /\b(select\b[\s\S]+?\bfrom|insert\s+into|update\s+\S+\s+set|delete\s+from|merge\s+into|copy\s+into|create\s+(or\s+replace\s+)?(temp(orary)?\s+)?(table|view|schema|database|stage|function|procedure)|alter\s+table|drop\s+(table|view)|with\s+\w+\s+as\s*\()/i

/** Whether a text holds a SQL statement. */
export function looksLikeSql(text: string): boolean {
  return SQL.test(text)
}

// ---------- a shell line ----------

/**
 * A shell line as its commands: cut at `&&`, `||`, `|`, `&`, `;` and new lines, with quoted text
 * kept whole. The body of a here-document is left out: it is input, not commands.
 */
export function commandsOf(line: string): string[] {
  const kept: string[] = []
  let until: string | undefined
  for (const row of line.split('\n')) {
    if (until !== undefined) {
      if (row.trim() === until) until = undefined
      continue
    }
    kept.push(row)
    until = /<<-?\s*(['"]?)([A-Za-z_]\w*)\1/.exec(row)?.[2]
  }
  const source = kept.join('\n')
  const out: string[] = []
  let text = ''
  let quote = ''
  const cut = (): void => {
    const trimmed = text.trim()
    text = ''
    if (trimmed !== '') out.push(trimmed)
  }
  for (let i = 0; i < source.length; i++) {
    const c = source[i] as string
    if (quote !== '') {
      if (c === '\\' && quote === '"') text += c + (source[++i] ?? '')
      else {
        if (c === quote) quote = ''
        text += c
      }
    } else if (c === '\\') {
      const escaped = source[++i] ?? ''
      text += escaped === '\n' ? ' ' : c + escaped
    } else if (c === '"' || c === "'") {
      quote = c
      text += c
    } else if (c === ';' || c === '\n' || c === '|') cut()
    else if (c === '&' && !'<>'.includes(source[i - 1] ?? ' ') && source[i + 1] !== '>') cut()
    else text += c
  }
  cut()

  return out
}

/** Words put in front of a program that are not the program. */
const WRAPPERS = new Set(['sudo', 'time', 'command', 'exec', 'env', 'nohup', 'nice', 'then', 'do', 'else', '!'])
/** Commands that set a line up and say nothing about what it does. */
const SETUP = new Set(['cd', 'export', 'source', '.', 'set', 'unset', 'pushd', 'popd', 'alias', 'echo', 'true'])

/** A command's words, with the quotes around a whole word taken off. */
function wordsOf(command: string): string[] {
  return (command.match(/"(?:[^"\\]|\\.)*"|'[^']*'|\S+/g) ?? []).map(word => (/^(["']).*\1$/.test(word) ? word.slice(1, -1) : word))
}

/** A command as its program and arguments: no bracket, variable assignment or wrapper (`sudo`, `time`, `env`) in front. */
export function programOf(command: string): { program: string; args: string[] } {
  const words = wordsOf(command.replace(/^[({\s]+/, ''))
  for (;;) {
    const first = words[0]
    if (first === undefined) return { program: '', args: [] }
    if (/^[A-Za-z_]\w*=/.test(first)) words.shift()
    else if (WRAPPERS.has(first)) {
      words.shift()
      while (words[0]?.startsWith('-') === true) words.shift()
    } else break
  }
  const program = baseName(words[0] ?? '').replace(/\.exe$/i, '').toLowerCase()

  return { program, args: words.slice(1) }
}

type Tooling = { language?: Language; database?: Database }

const PROGRAMS: readonly [RegExp, Tooling][] = [
  [/^(python\d*(\.\d+)?|py|pypy3?|ipython|pytest|pip\d*|uv|uvx|poetry|pipenv|jupyter|ruff|mypy|tox|nox)$/, { language: 'python' }],
  [/^(node|nodejs|npm|npx|bun|bunx|deno|pnpm|pnpx|yarn|jest|vitest|eslint|vite|webpack)$/, { language: 'javascript' }],
  [/^(tsc|tsx|ts-node)$/, { language: 'typescript' }],
  [/^snowsql$/, { database: 'snowflake' }],
  [/^bq$/, { database: 'bigquery' }],
  [/^(psql|mysql|mariadb|sqlite3?|duckdb|sqlcmd|clickhouse-client|mongosh|dbt)$/, { database: 'database' }],
]

/** Programs that run another program: the word after them (after `run`, for the second group) is what runs. */
const RUNNERS = new Set(['npx', 'bunx', 'pnpx', 'uvx'])
const RUN_RUNNERS = new Set(['uv', 'poetry', 'pipenv', 'hatch', 'pdm'])

const SCRIPT = /\.(py|ipynb|js|mjs|cjs|jsx|ts|tsx|mts|cts|sh|bash|zsh|sql)$/i

/** What a program is for: a language's tool, a database's client, or neither. */
function toolingOf(program: string, args: readonly string[]): Tooling {
  if (program === 'snow' && args[0] === 'sql') return { database: 'snowflake' }
  if (/^(bash|sh|zsh|fish|dash|ksh)$/.test(program)) {
    return args.some(arg => !arg.startsWith('-') && languageOfPath(arg) === 'shell') ? { language: 'shell' } : {}
  }
  const own = PROGRAMS.find(([pattern]) => pattern.test(program))?.[1] ?? {}
  const rest = RUNNERS.has(program) ? args : RUN_RUNNERS.has(program) && args[0] === 'run' ? args.slice(1) : undefined
  const inner = rest?.find(arg => !arg.startsWith('-'))
  if (inner === undefined) return own
  const at = rest?.indexOf(inner) ?? 0
  const found = toolingOf(baseName(inner).toLowerCase(), rest?.slice(at + 1) ?? [])

  return found.language !== undefined || found.database !== undefined ? found : own
}

/** Text safe for a label: one line, no control characters, cut to SUBJECT_CHARS. */
export function clip(text: string, max = SUBJECT_CHARS): string {
  const clean = text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()

  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`
}

/** Programs whose first word is a subcommand: it says what they do, and is never data. */
const SUBCOMMANDS = new Set([
  'apt', 'aws', 'az', 'bq', 'brew', 'bun', 'cargo', 'claude', 'conda', 'dbt', 'deno', 'docker', 'dotnet', 'gcloud', 'gh', 'git', 'go',
  'kubectl', 'make', 'npm', 'npx', 'pip', 'pip3', 'pnpm', 'poetry', 'snow', 'terraform', 'uv', 'yarn',
])

/** What a command is called in a label: its script's name, else the program, with its subcommand where it has them. */
function subjectOf(program: string, args: readonly string[]): string {
  const script = args.find(arg => !arg.startsWith('-') && SCRIPT.test(arg))
  if (script !== undefined) return clip(baseName(script))
  const module = args[args.indexOf('-m') + 1]
  if (/^python/.test(program) && args.includes('-m') && module !== undefined) return clip(module)
  const first = args[0]

  return clip(first !== undefined && SUBCOMMANDS.has(program) && /^[a-z][a-z0-9:-]*$/i.test(first) ? `${program} ${first}` : program)
}

// ---------- a tool call ----------

/** What one tool call is, for the companion. */
export type Work = {
  activity: 'writing' | 'querying' | 'reading' | 'searching' | 'browsing' | 'running' | 'delegating' | 'waiting' | 'working'
  /** The sentence the row above the prompt shows. */
  label: string
  language?: Language
  database?: Database
  /** A call that only looks: it counts toward ANALYZE_AFTER. */
  isReadOnly: boolean
  /** A query or a script run: thinking right after it is analyzing its result. */
  isResult: boolean
  /** The file a Write or an Edit names, when the code in it talks to a warehouse: remembered for when it runs. */
  script?: string
}

const LANGUAGE_NAME: Readonly<Record<Language, string>> = {
  python: 'Python',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  sql: 'SQL',
  shell: 'a shell script',
  code: 'code',
}

const DATABASE_NAME: Readonly<Record<Database, string>> = {
  snowflake: 'Snowflake',
  bigquery: 'BigQuery',
  database: 'a database',
}

/** A badge's name, for alt text and the pane's legend. */
export const BADGE_NAME: Readonly<Record<Badge, string>> = {
  python: 'Python',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  sql: 'SQL',
  shell: 'Shell',
  code: 'Code',
  snowflake: 'Snowflake',
  bigquery: 'BigQuery',
  database: 'Database',
}

const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)

const plain = (activity: Work['activity'], label: string, isReadOnly = false): Work => ({ activity, label, isReadOnly, isResult: false })

/** The code a Write, an Edit, a MultiEdit or a NotebookEdit puts in the file. */
function writtenText(call: Readonly<Record<string, unknown>>): string {
  const parts = [call['content'], call['new_string'], call['new_source']]
  const edits = call['edits']
  if (Array.isArray(edits)) for (const edit of edits) parts.push((edit as { new_string?: unknown } | null)?.new_string)

  return parts.filter((part): part is string => typeof part === 'string').join('\n')
}

function writeWork(call: Readonly<Record<string, unknown>>, verb: 'Writing' | 'Editing'): Work {
  const path = text(call['file_path']) ?? text(call['notebook_path'])
  const name = path === undefined ? undefined : clip(baseName(path))
  const language = path === undefined ? undefined : languageOfPath(path)
  const isScript = language === 'python' || language === 'javascript' || language === 'typescript'
  const database = isScript ? databaseInCode(writtenText(call)) : undefined
  const what =
    language === undefined
      ? (name ?? 'a file')
      : `${LANGUAGE_NAME[language]}${database === undefined ? '' : ` for ${DATABASE_NAME[database]}`}${name === undefined ? '' : `: ${name}`}`

  return {
    activity: 'writing',
    label: `${verb} ${what}`,
    isReadOnly: false,
    isResult: false,
    ...(language === undefined ? {} : { language }),
    ...(database === undefined ? {} : { database }),
    ...(database !== undefined && name !== undefined ? { script: name } : {}),
  }
}

function shellWork(command: string, scripts: ReadonlyMap<string, Database>): Work {
  type Part = { program: string; args: string[]; tooling: Tooling }
  const parts: Part[] = commandsOf(command)
    .map(programOf)
    .filter(part => part.program !== '')
    .map(part => ({ ...part, tooling: toolingOf(part.program, part.args) }))
  const part =
    parts.find(one => one.tooling.database !== undefined) ??
    parts.find(one => one.tooling.language !== undefined) ??
    parts.find(one => !SETUP.has(one.program)) ??
    parts[0]
  if (part === undefined) return plain('running', 'Running a command')
  const subject = subjectOf(part.program, part.args)
  const { language } = part.tooling
  if (part.tooling.database !== undefined) {
    const database = part.tooling.database
    const hasSql = looksLikeSql(command) || part.args.some(arg => !arg.startsWith('-') && languageOfPath(arg) === 'sql')

    return {
      activity: 'querying',
      label: hasSql ? `Running SQL on ${DATABASE_NAME[database]}: ${subject}` : `Querying ${DATABASE_NAME[database]}: ${subject}`,
      database,
      isReadOnly: false,
      isResult: true,
      ...(hasSql ? { language: 'sql' as const } : {}),
    }
  }
  if (language === undefined) return plain('running', `Running a command: ${subject}`)
  // A script queries a warehouse when its code says so: inline in the command, or in a file this session wrote.
  const script = part.args.find(arg => !arg.startsWith('-') && SCRIPT.test(arg))
  const database = language === 'shell' ? undefined : (databaseInCode(command) ?? (script === undefined ? undefined : scripts.get(baseName(script))))
  if (database !== undefined) {
    return {
      activity: 'querying',
      label: `Querying ${DATABASE_NAME[database]} with ${LANGUAGE_NAME[language]}: ${subject}`,
      language,
      database,
      isReadOnly: false,
      isResult: true,
    }
  }

  return { activity: 'running', label: `Running ${LANGUAGE_NAME[language]}: ${subject}`, language, isReadOnly: false, isResult: true }
}

const OWN_KEYS = new Set(['tool', 'tool_use_id', 'agentId'])

function mcpWork(call: Readonly<Record<string, unknown>> & { tool: string }): Work {
  const [, server = '', ...rest] = call.tool.split('__')
  const name = rest.join(' ')
  const where = `${server} ${name}`.toLowerCase()
  const words = (value: string): string => clip(value.replace(/[_-]+/g, ' '))
  const database: Database | undefined = /snowflake/.test(where)
    ? 'snowflake'
    : /big[_-]?query/.test(where)
      ? 'bigquery'
      : /(postgres|mysql|mariadb|sqlite|duckdb|redshift|databricks|clickhouse|mssql|sqlserver|oracle|supabase|database)/.test(server.toLowerCase())
        ? 'database'
        : undefined
  if (database !== undefined) {
    const hasSql = Object.entries(call).some(([key, value]) => !OWN_KEYS.has(key) && typeof value === 'string' && looksLikeSql(value))

    return {
      activity: 'querying',
      label: hasSql ? `Running SQL on ${DATABASE_NAME[database]}` : `Querying ${DATABASE_NAME[database]}${name === '' ? '' : `: ${words(name)}`}`,
      database,
      isReadOnly: false,
      isResult: true,
      ...(hasSql ? { language: 'sql' as const } : {}),
    }
  }
  if (/(browser|chrome|playwright|puppeteer)/.test(where)) return plain('browsing', 'Browsing the web')

  return plain('working', `Using ${words(server) || 'a connected tool'}${name === '' ? '' : `: ${words(name)}`}`)
}

/** The host of a URL, or undefined. */
function hostOf(url: string | undefined): string | undefined {
  return url === undefined ? undefined : /^[a-z][a-z0-9+.-]*:\/\/([^/:?#@]+)/i.exec(url)?.[1]
}

/**
 * What a tool call is: its activity, its sentence, and its language and database badges.
 * `call` is the call as `tool.call` gives it (the tool's name and its input's fields); a call
 * still streaming may hold only some of them. `scripts` names the files this session wrote that
 * talk to a warehouse.
 */
export function classifyCall(call: Readonly<Record<string, unknown>> & { tool: string }, scripts: ReadonlyMap<string, Database> = new Map()): Work {
  const tool = call.tool
  switch (tool) {
    case 'Write':
      return writeWork(call, 'Writing')
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return writeWork(call, 'Editing')
    case 'Read':
    case 'NotebookRead': {
      const path = text(call['file_path']) ?? text(call['notebook_path'])

      return plain('reading', `Reading ${path === undefined ? 'a file' : clip(baseName(path))}`, true)
    }
    case 'Grep':
    case 'Glob':
    case 'LS':
    case 'ToolSearch':
      return plain('searching', 'Searching the project', true)
    case 'WebSearch':
      return plain('browsing', 'Searching the web', true)
    case 'WebFetch': {
      const host = hostOf(text(call['url']))

      return plain('browsing', host === undefined ? 'Reading a web page' : `Reading a web page: ${clip(host)}`, true)
    }
    case 'Bash':
    case 'PowerShell': {
      const command = text(call['command'])

      return command === undefined ? plain('running', 'Running a command') : shellWork(command, scripts)
    }
    case 'BashOutput':
    case 'KillShell':
    case 'Monitor':
      return plain('running', 'Checking a background command')
    case 'Agent':
    case 'Task': {
      const what = text(call['description']) ?? text(call['subagent_type'])

      return plain('delegating', what === undefined ? 'Delegating to a helper' : `Delegating to a helper: ${clip(what)}`)
    }
    case 'AskUserQuestion':
      return plain('waiting', 'Waiting on you: it has a question')
    case 'ExitPlanMode':
      return plain('waiting', 'Waiting on you: a plan to approve')
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
      return plain('working', 'Planning the next steps')
    case 'Skill': {
      const skill = text(call['skill']) ?? text(call['command'])

      return plain('working', skill === undefined ? 'Using a skill' : `Using a skill: ${clip(skill)}`)
    }
    default:
      return tool.startsWith('mcp__') ? mcpWork(call) : plain('working', `Using a tool: ${clip(tool)}`)
  }
}

/** A work's badges: its language, then its database. */
export function badgesOf(work: Pick<Work, 'language' | 'database'>): Badge[] {
  return [work.language, work.database].filter((badge): badge is Badge => badge !== undefined)
}

// ---------- a call still streaming ----------

/** A string field of a JSON object that is still streaming in, once its closing quote has arrived. */
export function partialField(json: string, key: string): string | undefined {
  const match = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(json)
  if (match === null) return undefined
  try {
    return text(JSON.parse(`"${match[1] ?? ''}"`))
  } catch {
    return undefined
  }
}

const WRITE_TOOLS: ReadonlySet<string> = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])

/**
 * What a tool call is while its input still streams: by its name, and by the file or command
 * once that has arrived. The code of a file being written is read as far as it has come, for the
 * client library it imports.
 */
export function classifyPartial(tool: string, json: string, scripts: ReadonlyMap<string, Database> = new Map()): Work {
  const fields: Record<string, unknown> = {}
  for (const key of ['file_path', 'notebook_path', 'command', 'url', 'description']) {
    const value = partialField(json, key)
    if (value !== undefined) fields[key] = value
  }
  if (WRITE_TOOLS.has(tool)) fields['content'] = json.replace(/\\n/g, '\n').replace(/\\(["'\\/])/g, '$1')

  return classifyCall({ ...fields, tool }, scripts)
}

// ---------- the activity ----------

/** What is known of the session, in the main loop only. */
export type Facts = {
  /** The main loop has a turn running. */
  busy: boolean
  /** What the model's stream last showed in this turn: thinking, writing its answer, or writing a tool call. */
  phase?: { kind: 'thinking' | 'answering' | 'preparing'; at: number; work?: Work }
  /** The main loop's last tool call in this turn. */
  call?: { work: Work; at: number; isRunning: boolean }
  /** Read-only calls in a row, the last one included. */
  streak: number
  /** The last call that ended was a query or a script run. */
  hasResult: boolean
  /** The oldest open ask: when it began, and what it asks to do. */
  waiting?: { since: number; label?: string }
  /** Subagents running. */
  helpers: number
  /** When the last main turn ended with an answer. */
  doneAt?: number
  /** When the last main turn ended in an error or a refusal. */
  oopsAt?: number
  /** A sentence naming background work that is still running. It shows only once the main session is idle and no helper is. */
  job?: string
}

/** What shows: a Now without its time. */
export type Shown = Pick<Now, 'activity' | 'label' | 'badges' | 'isThinking'>

const show = (activity: Activity, label: string, badges: Badge[] = [], isThinking = false): Shown => ({ activity, label, badges, isThinking })

const helpersWords = (count: number): string => `${count} helper${count === 1 ? '' : 's'}`

const lowerFirst = (label: string): string => label.slice(0, 1).toLowerCase() + label.slice(1)

/** How a main turn's end shows: done after an answer, oops after an error or a refusal, nothing after an abort. */
export function endOf(reason: string, isAborted: boolean): 'done' | 'oops' | undefined {
  if (isAborted) return undefined
  if (reason === 'answer') return 'done'

  return reason === 'error' || reason === 'refusal' ? 'oops' : undefined
}

function workShown(work: Work, f: Facts): Shown {
  if (work.isReadOnly && f.streak >= ANALYZE_AFTER) return show('analyzing', `Analyzing: ${lowerFirst(work.label)}`)
  if (work.activity === 'delegating' && f.helpers > 1) return show('delegating', `Delegating to ${helpersWords(f.helpers)}`)

  return show(work.activity, work.label, badgesOf(work))
}

/**
 * What the companion shows for the facts at `now`. The first rule that holds decides:
 * 1. An ask open for WAIT_DELAY_MS: waiting. It wins over everything.
 * 2. In a main turn: the tool call, while it runs, until the stream shows something newer, and
 *    for STICKY_MS at least; then what the stream shows (thinking, the answer, a call being
 *    written). Read-only calls in a row, and thinking after them or after a query or a script
 *    run, are analyzing.
 * 3. After a main turn: done for DONE_MS, or oops for OOPS_MS; then delegating while subagents
 *    run; then a background job that is still running; then idle.
 */
export function activityFor(f: Facts, now: number): Shown {
  if (f.waiting !== undefined && now - f.waiting.since >= WAIT_DELAY_MS) {
    const label = f.waiting.label
    if (label === undefined) return show('waiting', 'Waiting on you')

    return show('waiting', label.startsWith('Waiting') ? label : `Waiting for your OK (${lowerFirst(label)})`)
  }
  if (f.busy) {
    const { call, phase } = f
    if (call !== undefined && (call.isRunning || phase === undefined || phase.at < call.at || now - call.at < STICKY_MS)) {
      return workShown(call.work, f)
    }
    if (phase?.kind === 'preparing' && phase.work !== undefined) return workShown(phase.work, { ...f, streak: f.streak + (phase.work.isReadOnly ? 1 : 0) })
    if (phase?.kind === 'answering') return show('answering', 'Writing the answer')
    if (phase?.kind === 'thinking') {
      if (f.hasResult) return show('analyzing', 'Analyzing the results', [], true)

      return f.streak >= ANALYZE_AFTER ? show('analyzing', 'Analyzing what it found', [], true) : show('thinking', 'Thinking', [], true)
    }

    return f.helpers > 0 ? show('delegating', `Delegating to ${helpersWords(f.helpers)}`) : show('working', 'Getting started')
  }
  if (f.doneAt !== undefined && now - f.doneAt < DONE_MS) return show('done', 'Done')
  if (f.oopsAt !== undefined && now - f.oopsAt < OOPS_MS) return show('oops', 'Something went wrong')
  if (f.helpers > 0) return show('delegating', `${helpersWords(f.helpers)} still working`)
  if (f.job !== undefined) return show('running', f.job)

  return show('idle', 'Ready when you are')
}

/** The activities of a running turn's own work: a change between two of them waits out HOLD_MS. */
const WORK: ReadonlySet<Activity> = new Set(['thinking', 'analyzing', 'writing', 'querying', 'reading', 'searching', 'browsing', 'running', 'answering', 'delegating'])

/** A change shown at once; any other waits out HOLD_MS. */
export function isUrgent(from: Activity | undefined, to: Activity): boolean {
  return from === undefined || !WORK.has(from) || !WORK.has(to)
}

/** Whether two things to show are the same on screen. */
export function isSameShown(a: Shown, b: Shown): boolean {
  return a.activity === b.activity && a.label === b.label && a.isThinking === b.isThinking && a.badges.join() === b.badges.join()
}

/** The soonest time after `now` at which time alone changes what shows, if any. */
export function nextChange(f: Facts, now: number): number | undefined {
  const times: number[] = []
  if (f.waiting !== undefined) times.push(f.waiting.since + WAIT_DELAY_MS)
  if (f.busy && f.call !== undefined && !f.call.isRunning) times.push(f.call.at + STICKY_MS)
  if (!f.busy && f.doneAt !== undefined) times.push(f.doneAt + DONE_MS)
  if (!f.busy && f.oopsAt !== undefined) times.push(f.oopsAt + OOPS_MS)
  const later = times.filter(time => time > now)

  return later.length === 0 ? undefined : Math.min(...later)
}

// ---------- the thought bubble's text ----------

/** The thinking kept in memory with more of it added: its last TAIL_CHARS characters. */
export function appendThought(tail: string, more: string): string {
  return (tail + more).slice(-TAIL_CHARS)
}

/** How many columns a character takes: two for East Asian wide and full-width forms, none for combining marks. */
export function widthOf(ch: string): number {
  const point = ch.codePointAt(0) ?? 0
  if (point === 0x200b || point === 0x200d || point === 0xfe0f || (point >= 0x0300 && point <= 0x036f)) return 0
  const isWide =
    (point >= 0x1100 && point <= 0x115f) ||
    (point >= 0x2e80 && point <= 0xa4cf) ||
    (point >= 0xac00 && point <= 0xd7a3) ||
    (point >= 0xf900 && point <= 0xfaff) ||
    (point >= 0xfe30 && point <= 0xfe4f) ||
    (point >= 0xff00 && point <= 0xff60) ||
    (point >= 0xffe0 && point <= 0xffe6) ||
    (point >= 0x1f300 && point <= 0x1faff) ||
    (point >= 0x20000 && point <= 0x3fffd)

  return isWide ? 2 : 1
}

/** A text's width in columns. */
export function columnsOf(line: string): number {
  let total = 0
  for (const ch of line) total += widthOf(ch)

  return total
}

/** One paragraph as lines no wider than `width` columns: broken at spaces, and inside a word only when the word alone is too wide. */
function wrap(paragraph: string, width: number): string[] {
  const lines: string[] = []
  let line = ''
  let used = 0
  const push = (): void => {
    if (line !== '') lines.push(line)
    line = ''
    used = 0
  }
  for (const word of paragraph.split(' ')) {
    if (word === '') continue
    const wide = columnsOf(word)
    if (used > 0 && used + 1 + wide <= width) {
      line += ` ${word}`
      used += 1 + wide
      continue
    }
    push()
    if (wide <= width) {
      line = word
      used = wide
      continue
    }
    for (const ch of word) {
      const w = widthOf(ch)
      if (used + w > width) push()
      line += ch
      used += w
    }
  }
  push()

  return lines
}

/**
 * The thinking as the bubble's lines: its last `maxLines` lines at `width` columns, with `…` in
 * front when earlier thinking was left out. Control characters are dropped and runs of spaces
 * and of blank lines are closed up.
 */
export function bubbleLines(thought: string, width: number, maxLines: number): string[] {
  if (width < 4 || maxLines < 1) return []
  const lines = thought
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(row => row.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(row => row !== '')
    .flatMap(row => wrap(row, width))
  const isCut = lines.length > maxLines || thought.length >= TAIL_CHARS
  const last = lines.slice(-maxLines)
  const first = last[0]
  if (!isCut || first === undefined) return last
  // The first line shown may begin mid-sentence, or mid-word where the memory was cut: mark it.
  last[0] = columnsOf(first) + 2 <= width ? `… ${first}` : `…${[...first].slice(2).join('')}`

  return last
}

// ---------- background jobs ----------

/** A job a tool result just started. `detail` is the fact for the one time-left question, and is not kept. */
export type JobStart = {
  readonly id: string
  readonly name: string
  readonly detail: string
  /** How long until the engine kills it, when the call said. */
  readonly stopInMs?: number
  /** A workflow's run, so a later agent of that run can name the step. */
  readonly runId?: string
}

/** What Haiku's reply came to: a time left, or none. */
export type EstimateRead = { readonly minutes: number; readonly rationale: string } | 'none'

const DONE_STATUS = new Set(['completed', 'failed', 'killed'])

/** A `KEY=value` in front of a command, quoted or not. The value is never sent on. */
const LEADING_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'|"[^"]*"|\S+)\s*/

function recordOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined

  return value as Readonly<Record<string, unknown>>
}

function msOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

/** The command with every leading `KEY=value` left out, cut to what the question may carry. */
export function commandForAsk(command: string): string {
  let rest = command.trim()
  for (;;) {
    const next = rest.replace(LEADING_ASSIGNMENT, '')
    if (next === rest) break
    rest = next.trim()
  }

  return clip(rest, ASK_CHARS)
}

/**
 * A main-session tool result that left work running, or undefined.
 * A command that finished in the foreground, and one that ends with the final response, is neither.
 */
export function jobStarted(
  tool: string,
  input: Readonly<Record<string, unknown>>,
  result: unknown,
  scripts: ReadonlyMap<string, Database> = new Map(),
): JobStart | undefined {
  const out = recordOf(result)
  if (out === undefined) return undefined
  if (tool === 'Bash' || tool === 'PowerShell') {
    const id = text(out['backgroundTaskId'])
    if (id === undefined || out['backgroundEndsWithFinalResponse'] === true) return undefined
    const command = text(input['command'])
    const fallback = command === undefined ? 'Running a command' : classifyCall({ tool, command }, scripts).label
    const timeout = msOf(input['timeout'])

    return {
      id,
      name: named(input['description'], fallback),
      detail: command === undefined ? '' : commandForAsk(command),
      ...(timeout === undefined ? {} : { stopInMs: timeout }),
    }
  }
  if (tool === 'Monitor') {
    const id = text(out['taskId'])
    if (id === undefined) return undefined
    const command = text(input['command'])
    const persistent = out['persistent'] === true
    const timeout = persistent ? undefined : (msOf(out['timeoutMs']) ?? msOf(input['timeout_ms']))

    return {
      id,
      name: named(input['description'], classifyCall({ tool }, scripts).label),
      detail: command === undefined ? '' : commandForAsk(command),
      ...(timeout === undefined ? {} : { stopInMs: timeout }),
    }
  }
  if (tool === 'Workflow') {
    const status = text(out['status'])
    if (status !== 'async_launched' && status !== 'remote_launched') return undefined
    const id = text(out['taskId'])
    if (id === undefined) return undefined
    const workflowName = text(out['workflowName'])
    const summary = text(out['summary'])
    const summaryAsk = summary === undefined ? '' : clip(summary, ASK_CHARS)
    const name = named(workflowName ?? summary, classifyCall({ tool }, scripts).label)
    const runId = text(out['runId'])

    return {
      id,
      name,
      detail: summaryAsk === '' || summaryAsk === name ? '' : summaryAsk,
      ...(runId === undefined ? {} : { runId }),
    }
  }

  return undefined
}

function named(value: unknown, fallback: string): string {
  const raw = text(value)
  if (raw === undefined) return fallback
  const cut = clip(raw)

  return cut === '' ? fallback : cut
}

/** The task a `TaskStop` ends, by `task_id` or the older `shell_id`. */
export function jobStopped(tool: string, input: Readonly<Record<string, unknown>>): string | undefined {
  if (tool !== 'TaskStop') return undefined

  return text(input['task_id']) ?? text(input['shell_id'])
}

/** A notification status that means the task is over. */
export function isJobOver(status: string | undefined): boolean {
  return status !== undefined && DONE_STATUS.has(status)
}

/** A notification's first line, cut to an update. */
export function noteOf(body: string): string {
  return clip(body.split(/\r?\n/, 1)[0] ?? '', UPDATE_CHARS)
}

/** A workflow agent's start, as the job's latest update: `step N` and its short description. */
export function stepUpdate(description: string | undefined, agentIndex: number | undefined): string {
  const step = typeof agentIndex === 'number' && Number.isInteger(agentIndex) && agentIndex >= 0 ? `step ${agentIndex}` : ''
  const what = description === undefined ? '' : description.trim()
  const joined = step === '' ? what : what === '' ? step : `${step} · ${what}`

  return clip(joined, UPDATE_CHARS)
}

/** The one question put to Haiku. The shape is in the words as well as the schema. */
export function estimatePrompt(name: string, detail: string): string {
  const fact = detail.trim() === '' ? '' : `\nFact: ${detail.trim()}`

  return [
    'How long is this background work likely to have left, from now?',
    'Reply with JSON only: {"minutes": <number or null>, "rationale": "<one sentence>"}.',
    'minutes is the time remaining in minutes, or null when you cannot tell.',
    'rationale is one sentence, at most 120 characters, with no command and no secret.',
    `Work: ${name}${fact}`,
  ].join('\n')
}

/** Haiku's reply, or `none` when it is not a usable time left. */
export function readEstimate(body: string): EstimateRead {
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) return 'none'
  let parsed: unknown
  try {
    parsed = JSON.parse(body.slice(start, end + 1))
  } catch {
    return 'none'
  }
  const record = recordOf(parsed)
  if (record === undefined) return 'none'
  const minutes = record['minutes']
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 0) return 'none'
  const rationale = record['rationale']

  return { minutes, rationale: typeof rationale === 'string' ? clip(rationale, RATIONALE_CHARS) : '' }
}
