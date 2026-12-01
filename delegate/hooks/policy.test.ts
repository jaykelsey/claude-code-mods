import { describe, expect, test } from 'claude-code/testing'

import {
  AGENT_NOTE,
  DEFAULTS,
  EMPTY_NOTE,
  GOOD_SCORE,
  KEEP_SESSIONS,
  MARK,
  POLICY_TEXT,
  RANKS,
  TASK_DENY_LIMIT,
  VERSION,
  agentNote,
  briefKey,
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
  fmtTokens,
  gateAfter,
  gateWith,
  isCounted,
  isEmptyAnswer,
  isGeneric,
  isLive,
  isReadOnly,
  isRole,
  levelOf,
  judgeSpawn,
  nudgeText,
  parseArgs,
  policyText,
  rankOf,
  rankText,
  remember,
  runAfter,
  scoreOf,
  scoreText,
  sessionKeys,
  shapeOf,
  statusText,
  storeKey,
  streakOf,
  sumCounts,
  taskKey,
  tokensOf,
  withFooter,
} from './policy'
import type { Brief, JudgeContext } from './policy'

const CONFIG = { normalise: true, requireTag: true, blockNested: true } as const

const ctx = (over: Partial<JudgeContext> = {}): JudgeContext => ({
  isNested: false,
  config: CONFIG,
  seen: [],
  ...over,
})

const FULL = [
  '[difficulty: routine]',
  'Goal: list the exported functions in /home/me/proj/src/auth.ts.',
  'Scope: read-only, do not edit anything.',
  'Done when you have listed them all.',
  'Return format: a numbered list, under 200 words.',
  'Do not spawn agents.',
].join('\n')

const brief = (over: Partial<Brief> = {}): Brief => ({
  type: 'general-purpose',
  description: 'List auth exports',
  prompt: FULL,
  ...over,
})

const UNTAGGED_FULL = FULL.replace('[difficulty: routine]\n', '')

/** A brief with a tag and an anchor, and nothing else the footer adds. */
const BARE = '[difficulty: lookup]\nFind where the session key is read in /home/me/proj/src/state.ts and say which functions call it, with enough context for a stranger to follow.'

describe('reading a brief', () => {
  test('finds each part of a complete brief', () => {
    expect(shapeOf('List auth exports', FULL)).toEqual({ tag: true, scope: true, done: true, ret: true, nospawn: true, vague: false })
  })

  test('reads the tag in the description or in the first 400 characters only', () => {
    expect(shapeOf('[difficulty: hard] Plan the move', 'x'.repeat(300)).tag).toBe(true)
    expect(shapeOf('Plan the move', `[Difficulty: Deep]\n${'x'.repeat(300)}`).tag).toBe(true)
    expect(shapeOf('Plan the move', `${'x'.repeat(401)} [difficulty: hard]`).tag).toBe(false)
    expect(shapeOf('Plan the move', '[difficulty: easy] do it').tag).toBe(false)
    expect(shapeOf('Plan the move', '[difficulty: hard') .tag).toBe(false)
  })

  test('calls a short brief with no anchor vague, and a short brief with an anchor not vague', () => {
    expect(shapeOf('x', 'Look around.').vague).toBe(true)
    expect(shapeOf('x', 'Check /home/me/a/b.ts for the call.').vague).toBe(false)
    expect(shapeOf('x', 'Check `parseArgs` for the call.').vague).toBe(false)
    expect(shapeOf('x', 'Read https://example.com/docs and say what it states about caps').vague).toBe(false)
    expect(shapeOf('x', 'y'.repeat(250)).vague).toBe(false)
    expect(shapeOf('x', 'y'.repeat(249)).vague).toBe(true)
  })

  test('a short brief that names a relative path, a file of any common kind or a symbol is not vague', () => {
    const named = [
      '[difficulty: lookup] Find where parseConfig is defined in src/main.go and list its callers',
      'Check src/main.go for the call.',
      'Check ./run for the call.',
      'Check ../shared/util for the call.',
      'List what the hooks/ folder holds.',
      'Read conf/app.properties and say what it sets.',
      'Summarise Cargo.toml.',
      'Read main.rs and say what it does.',
      'What does kernel.c include?',
      'Say what the Dockerfile installs.',
      'Say what .gitignore leaves out.',
      'Find the callers of parseConfig.',
      'Find where TurnMemo is declared.',
      'Find the readers of max_live.',
      'Find the readers of MAX_LIVE.',
      'Say what config.maxLive is used for.',
      'Who calls main()?',
      'Who calls Parser::parse?',
    ]
    for (const prompt of named) expect([prompt, shapeOf('x', prompt).vague]).toEqual([prompt, false])
  })

  test('a short brief that names nothing stays vague, whatever everyday words it uses', () => {
    const vague = [
      'look into the bug',
      '[difficulty: hard] look into the bug',
      'Investigate why the tests fail and fix it.',
      'Check the client/server code and/or the docs, e.g. the usual places, i.e. everywhere.',
      'Look into the JavaScript bug on GitHub that macOS users see.',
      'It broke at 9 a.m. in the U.S. office, w/o warning, 24/7.',
      'Is version 2.1 or v3.10 the one with the yes/no question?',
      'Fix the file(s) that need it.',
    ]
    for (const prompt of vague) expect([prompt, shapeOf('x', prompt).vague]).toEqual([prompt, true])
  })

  test('knows which agent types it judges', () => {
    for (const type of ['general-purpose', 'Explore', 'Plan', 'claude', 'claude-code-guide', 'statusline-setup', undefined, '']) expect(isGeneric(type)).toBe(true)
    for (const type of ['fork', 'delegate:scout', 'statslab:stats-planner', 'gsd-executor']) expect(isGeneric(type)).toBe(false)
    expect(isRole('delegate:scout')).toBe(true)
    expect(isRole('statslab:stats-planner')).toBe(false)
    expect(isRole(undefined)).toBe(false)
  })

  test('makes one key for one task, whatever the case and spacing', () => {
    expect(taskKey(undefined, '  List  AUTH exports ')).toBe(taskKey('general-purpose', 'list auth exports'))
    expect(taskKey('Explore', 'a')).not.toBe(taskKey('Plan', 'a'))
    expect(taskKey('Plan', 'x'.repeat(200)).length < 100).toBe(true)
  })

  test('a key holds the agent type and a hash, and none of the description', () => {
    const key = taskKey('Explore', 'Audit Acme payroll export')
    expect(key.startsWith('Explore|')).toBe(true)
    expect(key.toLowerCase()).not.toMatch(/acme|payroll|audit|export/)
    expect(taskKey('Explore', 'Audit Acme payroll export 2')).not.toBe(key)
  })

  test('a brief key is the task key and a hash of the prompt, and holds no text of either', () => {
    const key = briefKey('Explore', 'Audit Acme payroll export', 'Read the Zebra ledger.')
    expect(key.startsWith(`${taskKey('Explore', 'Audit Acme payroll export')}|`)).toBe(true)
    expect(key.split('|')).toHaveLength(3)
    expect(key.toLowerCase()).not.toMatch(/acme|payroll|audit|export|zebra|ledger/)
    expect(briefKey('Explore', 'Audit Acme payroll export', '  read the  ZEBRA ledger. ')).toBe(key)
    expect(briefKey('Explore', 'Audit Acme payroll export', 'Read the other ledger.')).not.toBe(key)
    expect(briefKey('Plan', 'x', 'p'.repeat(2_000_000)).length < 100).toBe(true)
  })
})

describe('judging an Agent call', () => {
  test('a complete brief passes unchanged and counts its shape', () => {
    const out = judgeSpawn(brief(), ctx())
    expect(out.verdict).toEqual({ kind: 'pass' })
    expect(out.isFirst).toBe(true)
    expect(out.shape?.tag).toBe(true)
  })

  test('a vague brief is denied once, then goes through with the footer', () => {
    const first = judgeSpawn(brief({ prompt: 'Look around.' }), ctx())
    expect(first.verdict.kind).toBe('deny')
    if (first.verdict.kind !== 'deny') return
    expect(first.verdict.why).toBe('vague')
    expect(first.verdict.reason).toMatch(/not ready/)
    expect(first.key).toBe(briefKey('general-purpose', 'List auth exports', 'Look around.'))
    const again = judgeSpawn(brief({ prompt: 'Look around.' }), ctx({ seen: remember([], first.key ?? '') }))
    expect(again.verdict.kind).toBe('rewrite')
    expect(again.isFirst).toBe(false)
  })

  test('an untagged brief is denied once and names the tag', () => {
    const untagged = FULL.replace('[difficulty: routine]\n', '')
    const first = judgeSpawn(brief({ prompt: untagged }), ctx())
    expect(first.verdict.kind).toBe('deny')
    if (first.verdict.kind !== 'deny') return
    expect(first.verdict.why).toBe('untagged')
    expect(first.verdict.reason).toContain('[difficulty: ...]')
    const again = judgeSpawn(brief({ prompt: untagged }), ctx({ seen: [first.key ?? ''] }))
    expect(again.verdict).toEqual({ kind: 'pass' })
  })

  test('a brief that is both vague and untagged is denied once, as vague, naming both', () => {
    const out = judgeSpawn(brief({ prompt: 'Look around.' }), ctx())
    expect(out.verdict.kind === 'deny' && out.verdict.reason).toMatch(/goal, scope.*difficulty/)
  })

  test('requireTag off leaves an untagged brief alone', () => {
    const untagged = FULL.replace('[difficulty: routine]\n', '')
    const out = judgeSpawn(brief({ prompt: untagged }), ctx({ config: { ...CONFIG, requireTag: false } }))
    expect(out.verdict).toEqual({ kind: 'pass' })
  })

  test('a tagged brief without a return format, done-when or no-spawn line gets exactly those lines', () => {
    const out = judgeSpawn(brief({ prompt: BARE }), ctx())
    expect(out.verdict.kind).toBe('rewrite')
    if (out.verdict.kind !== 'rewrite') return
    expect(out.verdict.added).toEqual(['return', 'done', 'nospawn'])
    expect(out.verdict.prompt.startsWith(BARE)).toBe(true)
    expect(out.verdict.prompt).toContain(MARK)
    expect(out.verdict.prompt).toContain('Return format:')
    expect(out.verdict.prompt).toContain('Done when:')
    expect(out.verdict.prompt).toContain('Do not spawn other agents.')
  })

  test('only the missing parts are added', () => {
    const noReturn = FULL.replace('Return format: a numbered list, under 200 words.\n', '')
    const out = judgeSpawn(brief({ prompt: noReturn }), ctx())
    expect(out.verdict.kind === 'rewrite' && out.verdict.added).toEqual(['return'])
  })

  test('the rewrite is idempotent: the rewritten brief passes', () => {
    const first = judgeSpawn(brief({ prompt: BARE }), ctx())
    if (first.verdict.kind !== 'rewrite') throw new Error('expected a rewrite')
    const second = judgeSpawn(brief({ prompt: first.verdict.prompt }), ctx())
    expect(second.verdict).toEqual({ kind: 'pass' })
    expect(withFooter(first.verdict.prompt, { done: false, ret: false, nospawn: false })).toEqual({ prompt: first.verdict.prompt, added: [] })
  })

  test('forks, role agents and other plugins\' agents are not judged and not counted', () => {
    for (const type of ['fork', 'delegate:reviewer', 'statslab:stats-planner']) {
      const out = judgeSpawn(brief({ type, prompt: 'Look around.' }), ctx())
      expect(out.verdict).toEqual({ kind: 'pass' })
      expect(out.shape).toBeUndefined()
      expect(out.isFirst).toBe(false)
    }
  })

  test('normalise off passes everything', () => {
    const out = judgeSpawn(brief({ prompt: 'Look around.' }), ctx({ config: { ...CONFIG, normalise: false } }))
    expect(out.verdict).toEqual({ kind: 'pass' })
    expect(out.shape).toBeUndefined()
  })

  test('a general agent that starts an agent is denied every time', () => {
    for (const callerType of ['general-purpose', 'Explore', 'Plan']) {
      const out = judgeSpawn(brief(), ctx({ isNested: true, callerType }))
      expect(out.verdict.kind === 'deny' && out.verdict.why).toBe('nested')
      const again = judgeSpawn(brief(), ctx({ isNested: true, callerType, seen: [taskKey('general-purpose', 'List auth exports')] }))
      expect(again.verdict.kind === 'deny' && again.verdict.why).toBe('nested')
    }
  })

  test('a general agent may not start any agent: a role, a fork or another plugin\'s agent too, and with normalise off', () => {
    for (const type of ['delegate:scout', 'fork', 'statslab:stats-planner']) {
      const out = judgeSpawn(brief({ type }), ctx({ isNested: true, callerType: 'general-purpose' }))
      expect(out.verdict.kind === 'deny' && out.verdict.why).toBe('nested')
    }
    const off = judgeSpawn(brief(), ctx({ isNested: true, callerType: 'Plan', config: { ...CONFIG, normalise: false } }))
    expect(off.verdict.kind === 'deny' && off.verdict.why).toBe('nested')
    expect(off.shape).toBeDefined()
    expect(judgeSpawn(brief({ type: 'fork' }), ctx({ isNested: true, callerType: 'Plan' })).shape).toBeUndefined()
  })

  test('an orchestrator from another plugin, an unknown caller or blockNested off may start agents', () => {
    expect(judgeSpawn(brief(), ctx({ isNested: true, callerType: 'gsd-debug-session-manager' })).verdict).toEqual({ kind: 'pass' })
    expect(judgeSpawn(brief(), ctx({ isNested: true, callerType: undefined })).verdict).toEqual({ kind: 'pass' })
    expect(judgeSpawn(brief(), ctx({ isNested: true, callerType: 'Explore', config: { ...CONFIG, blockNested: false } })).verdict).toEqual({ kind: 'pass' })
  })

  test('isLoose lets a first-seen vague or untagged brief through with the footer, and still denies a nested call', () => {
    expect(judgeSpawn(brief({ prompt: 'Look around.' }), ctx({ isLoose: true })).verdict.kind).toBe('rewrite')
    expect(judgeSpawn(brief({ prompt: UNTAGGED_FULL }), ctx({ isLoose: true })).verdict).toEqual({ kind: 'pass' })
    expect(judgeSpawn(brief(), ctx({ isLoose: true, isNested: true, callerType: 'Explore' })).verdict.kind).toBe('deny')
  })

  test('the same brief sent again goes through, whatever its description says now', () => {
    const first = judgeSpawn(brief({ prompt: UNTAGGED_FULL, description: 'List auth exports' }), ctx())
    expect(first.verdict.kind).toBe('deny')
    const again = judgeSpawn(brief({ prompt: UNTAGGED_FULL, description: 'Enumerate what auth exports' }), ctx({ seen: [first.key ?? ''] }))
    expect(again.verdict).toEqual({ kind: 'pass' })
    expect(again.isFirst).toBe(false)
    // Not across agent types: another type is another call.
    expect(judgeSpawn(brief({ prompt: UNTAGGED_FULL, type: 'Explore' }), ctx({ seen: [first.key ?? ''] })).verdict.kind).toBe('deny')
  })

  test('another brief under a description that was refused is judged afresh, and is not counted as a first brief', () => {
    const seen = [briefKey('general-purpose', 'Explore code', 'Look around.')]
    const other = judgeSpawn(brief({ prompt: 'Have a look at the other thing.', description: 'Explore code' }), ctx({ seen }))
    expect(other.verdict.kind).toBe('deny')
    expect(other.isFirst).toBe(false)
    expect(other.key).toBe(briefKey('general-purpose', 'Explore code', 'Have a look at the other thing.'))
    const fine = judgeSpawn(brief({ description: 'Explore code' }), ctx({ seen }))
    expect(fine.verdict).toEqual({ kind: 'pass' })
  })

  test('a task is denied TASK_DENY_LIMIT times at most, however its prompt is reworded', () => {
    let seen: string[] = []
    const verdicts: string[] = []
    for (let i = 0; i < 5; i += 1) {
      const out = judgeSpawn(brief({ prompt: `Look around, try ${i}.`, description: 'Explore code' }), ctx({ seen }))
      verdicts.push(out.verdict.kind)
      if (out.verdict.kind === 'deny' && out.key !== undefined) seen = remember(seen, out.key)
    }
    expect(TASK_DENY_LIMIT).toBe(2)
    expect(verdicts).toEqual(['deny', 'deny', 'rewrite', 'rewrite', 'rewrite'])
    expect(seen).toHaveLength(2)
  })

  test('the reason asks for the tag only when the tag is required', () => {
    const tagged = judgeSpawn(brief({ prompt: 'Look around.' }), ctx())
    expect(tagged.verdict.kind === 'deny' && tagged.verdict.reason).toMatch(/with \[difficulty: lookup\|routine\|careful\|hard\|deep\] as the first words, then the goal/)
    const untagged = judgeSpawn(brief({ prompt: 'Look around.' }), ctx({ config: { ...CONFIG, requireTag: false } }))
    expect(untagged.verdict.kind === 'deny' && untagged.verdict.reason).toMatch(/Send the Agent call again with the goal/)
    expect(untagged.verdict.kind === 'deny' && untagged.verdict.reason).not.toMatch(/difficulty/)
  })

  test('remember keeps the newest 40 and ignores a repeat', () => {
    let seen: string[] = []
    for (let i = 0; i < 60; i += 1) seen = remember(seen, `k${i}`)
    expect(seen).toHaveLength(40)
    expect(seen[39]).toBe('k59')
    expect(seen[0]).toBe('k20')
    expect(remember(seen, 'k30')).toBe(seen)
  })
})

/** The cue patterns agent-radar 0.4.0 reads, copied here as a mirror. The footer must match none of them. */
const RADAR_CUES: readonly RegExp[] = [
  /\b(?:implement|add|create|write|edit|modify|fix|update|change|rename|delete|remove|generate|refactor|migrate|commit|push|install)\b/,
  /\b(?:research\w*|compare|comparison|evaluat\w*|assess\w*|recommend\w*|synthesi[sz]\w*|critique|judge|weigh|analy[sz]\w*|argue|justify)\b/,
  /\b(?:review|audit(?:s|ing|ed)?|critique|verification|adversarial|red[- ]team)\b/,
  /\b(?:root[- ]?cause|diagnos\w*|debug\w*|race condition|deadlock|memory leak|flaky)\b/,
  /\b(?:architect\w*|trade-?offs?|rfc|design (?:a|an|the|doc)\b)/,
  /\b(?:security|vulnerab\w*|threat model|exploit|injection)\b/,
  /\b(?:optimi[sz]\w*|performance|bottleneck|profil\w*)\b/,
  /\b(?:prove|proof|invariant|correctness|algorithm|concurren\w*|distributed)\b/,
  /\b(?:why (?:does|is|do|did|are)|figure out why|investigate)\b/,
  /\b(?:find|locate|list|enumerate|where (?:is|are|does)|which (?:files?|functions?|modules?|tests?)|grep|search for|look ?up|inventory)\b/,
  /\b(?:summari[sz]e|overview|survey|map out|outline)\b/,
  /\bread[- ]only\b|\b(?:do not|don't|never|without)\s+(?:modify|edit|write|change|touch|delete|create|commit)\b/,
  /\b(?:think (?:hard|carefully|deeply)|ultrathink|very thorough|maximum effort|take your time)\b/,
  /\b(?:typo|one[- ]liner|trivial(?:ly)?|bump (?:the )?version|reformat|lint fix)\b/,
  /[\w.-]+\/[\w./-]+\.\w{1,6}\b/,
]

describe('the footer and agent-radar', () => {
  test('the footer matches none of the cue patterns radar reads, so it cannot change a routing', () => {
    const footer = withFooter('x', { done: false, ret: false, nospawn: false }).prompt.slice(1).toLowerCase()
    expect(footer.length > 200).toBe(true)
    for (const cue of RADAR_CUES) expect(cue.test(footer)).toBe(false)
  })

  test('radar sees the same tag after the rewrite, because the footer sits at the end', () => {
    const out = judgeSpawn(brief({ prompt: BARE }), ctx())
    if (out.verdict.kind !== 'rewrite') throw new Error('expected a rewrite')
    expect(shapeOf('x', out.verdict.prompt).tag).toBe(true)
    expect(out.verdict.prompt.slice(0, 20)).toBe('[difficulty: lookup]')
  })

  test('the fixed texts carry no brace, no placeholder and no description', () => {
    for (const text of [POLICY_TEXT, AGENT_NOTE, EMPTY_NOTE, nudgeText(8)]) {
      expect(text).not.toMatch(/\$\{|undefined|NaN|\[object/)
    }
    expect(nudgeText(9)).toContain('9 read-only calls')
    expect(POLICY_TEXT).toContain('delegate:scout')
  })
})

describe('the texts are built from the options', () => {
  /** Every number a text gives for agents at once, written as a word or as digits. */
  const WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
  const sizeOf = (text: string): string => text.split('\n').find(line => line.startsWith('Size:')) ?? ''
  const numbersIn = (line: string): number[] => [
    ...WORDS.flatMap((w, i) => (new RegExp(`\\b${w}\\b(?! agent per| per| at a time)`).test(line) ? [i + 1] : [])),
    ...[...line.matchAll(/\b\d+\b/g)].map(m => Number(m[0])),
  ]

  test('the default texts are the ones under the default options, and name the default caps', () => {
    expect(POLICY_TEXT).toBe(policyText(DEFAULTS))
    expect(AGENT_NOTE).toBe(agentNote(DEFAULTS))
    expect(sizeOf(POLICY_TEXT)).toBe(
      'Size: one agent per independent question, two to four in a single message. Use waves of at most five. Never run more than 8 at once. Start at most 16 in one turn and 25 in one session. Agents must not start agents.',
    )
    expect(nudgeText(6)).toBe(nudgeText(6, DEFAULTS))
    expect(nudgeText(6)).toContain('send two to four Agent calls in one message, one per question, each with a [difficulty: ...] tag, a done-when line and a return format.')
  })

  test('no number in the size line or the nudge is above a cap that is on', () => {
    for (const maxLive of [0, 1, 2, 3, 4, 5, 6, 8, 50]) {
      for (const maxTurn of [0, 1, 2, 3, 16]) {
        for (const maxSession of [0, 1, 4, 25]) {
          const config = { ...DEFAULTS, maxLive, maxTurn, maxSession }
          const caps = [maxLive, maxTurn, maxSession].filter(cap => cap > 0)
          const most = Math.max(5, ...caps)
          const line = sizeOf(policyText(config))
          const atOnce = line.split(/Never run|Start at most/)[0] ?? ''
          for (const n of numbersIn(atOnce)) expect([line, n <= Math.min(5, ...caps)]).toEqual([line, true])
          for (const n of numbersIn(line)) expect([line, n <= most]).toEqual([line, true])
          for (const n of numbersIn(nudgeText(6, config).split('If the rest')[1] ?? '')) expect(n <= Math.min(4, ...caps)).toBe(true)
          expect(line.includes(`Never run more than ${maxLive} at once.`)).toBe(maxLive > 0)
          expect(line.includes(`${maxTurn} in one turn`)).toBe(maxTurn > 0)
          expect(line.includes(`${maxSession} in one session`)).toBe(maxSession > 0)
        }
      }
    }
  })

  test('a cap of one sends agents one at a time', () => {
    const config = { ...DEFAULTS, maxLive: 1 }
    expect(sizeOf(policyText(config))).toBe(
      'Size: one agent per independent question, one agent at a time. Never run more than 1 at once. Start at most 16 in one turn and 25 in one session. Agents must not start agents.',
    )
    expect(nudgeText(6, config)).toContain('send one Agent call at a time, one per question, each with')
  })

  test('the tag is asked for only when a brief without it is refused', () => {
    for (const off of [{ requireTag: false }, { normalise: false }, { requireTag: false, normalise: false }]) {
      const config = { ...DEFAULTS, ...off }
      for (const text of [policyText(config), agentNote(config), nudgeText(6, config)]) expect(text).not.toMatch(/difficulty|tag/)
      expect(policyText(config)).toContain('Every Agent brief states the goal, the scope (what not to touch), a done-when line and a return format')
      expect(policyText(config)).toContain('Role agents carry that contract already: delegate:scout')
    }
    expect(POLICY_TEXT).toContain('Every Agent brief starts with [difficulty: lookup|routine|careful|hard|deep], then states the goal')
    expect(POLICY_TEXT).toContain('Role agents carry that contract already and need no tag: delegate:scout')
    expect(AGENT_NOTE).toContain('Start the prompt with [difficulty: lookup|routine|careful|hard|deep].')
  })

  test('blockNested off drops the line about agents that start agents, and no text carries a placeholder', () => {
    expect(policyText({ ...DEFAULTS, blockNested: false })).not.toContain('Agents must not start agents.')
    for (const config of [DEFAULTS, { ...DEFAULTS, maxLive: 0, maxTurn: 0, maxSession: 0 }, { ...DEFAULTS, maxLive: 2.5, requireTag: false, blockNested: false }]) {
      for (const text of [policyText(config), agentNote(config), nudgeText(7, config)]) expect(text).not.toMatch(/\$\{|undefined|NaN|\[object|  /)
    }
  })
})

describe('caps', () => {
  const cfg = { maxLive: 6, maxTurn: 8, maxSession: 25 }

  test('a cap holds at its number and not before', () => {
    expect(capCheck(5, 0, 0, cfg)).toBeUndefined()
    expect(capCheck(6, 0, 0, cfg)?.why).toBe('live')
    expect(capCheck(0, 7, 0, cfg)).toBeUndefined()
    expect(capCheck(0, 8, 0, cfg)?.why).toBe('turn')
    expect(capCheck(0, 0, 24, cfg)).toBeUndefined()
    expect(capCheck(0, 0, 25, cfg)?.why).toBe('session')
  })

  test('the live cap is named first, and a cap of 0 is off', () => {
    expect(capCheck(9, 9, 99, cfg)?.why).toBe('live')
    expect(capCheck(99, 99, 99, { maxLive: 0, maxTurn: 0, maxSession: 0 })).toBeUndefined()
  })

  test('the reasons tell the model what to do', () => {
    expect(capCheck(6, 0, 0, cfg)?.reason).toMatch(/Wait for a completion notice/)
    expect(capCheck(0, 8, 0, cfg)?.reason).toMatch(/fewer agents/)
    expect(capCheck(0, 0, 25, cfg)?.reason).toMatch(/Ask the person/)
  })
})

describe('read-only runs', () => {
  test('the reading tools count, and a Bash command counts only when it starts with a read command and writes nothing', () => {
    for (const tool of ['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch']) expect(isReadOnly(tool)).toBe(true)
    for (const cmd of ['ls -la', 'cat a.ts | head -5', 'cd /x && grep -rn foo .', 'git log --oneline', 'git diff', 'find . -name "*.ts"', 'wc -l a']) expect(isReadOnly('Bash', cmd)).toBe(true)
    for (const cmd of ['rm a', 'cat a > b', 'git commit -m x', 'npm test', 'find . -delete', 'find . -exec rm {} ;', 'ls | tee out', 'sed -i s/a/b/ f', 'echo hi', 'mkdir x']) expect(isReadOnly('Bash', cmd)).toBe(false)
    for (const tool of ['Edit', 'Write', 'Agent', 'Skill']) expect(isReadOnly(tool)).toBe(false)
    expect(isReadOnly('Bash')).toBe(false)
  })

  test('output thrown away, a joined stream and a > inside quotes are not writes', () => {
    const reads = [
      'ls x 2>/dev/null',
      'ls x 2> /dev/null',
      'ls x >/dev/null 2>&1',
      'ls x &>/dev/null',
      'grep "a>b" f',
      "grep 'a > b' f",
      'grep -c foo a.txt 2>&1 | sort | uniq -c',
      'cat a.ts | grep -v "=>" | wc -l',
      'git log --format="%h -> %s" | head -5',
      'cd /x; ls',
      'cd /x && cat a || cat b',
      'ls -la\ncat a.ts',
      'sed -n 1,20p a.ts',
      "awk '$3 > 5 {print $1}' data.csv",
      'git branch',
      'git branch -a -vv',
      'git blame -L 1,5 a.ts',
      'ls dir\\ with\\ spaces',
    ]
    for (const cmd of reads) expect([cmd, isReadOnly('Bash', cmd)]).toEqual([cmd, true])
  })

  test('a command after a read, a real redirect or a command inside the command is not read-only', () => {
    const others = [
      'cat x && npm publish',
      'cat x; rm x',
      'cat x || make install',
      'ls | xargs rm',
      'ls & rm x',
      'cat x >> y',
      'cat x 2> errors.txt',
      'grep "a" f > out',
      "grep 'a > b' f > out",
      'ls 2>/dev/null > listing',
      'ls >/dev/nullx',
      'ls $(rm -rf x)',
      'grep "$(make clean)" f',
      'ls `make clean`',
      'cat <(make clean)',
      'cat "unclosed',
      'sed -i s/a/b/ f',
      'sed -ni 1p f',
      'sed --in-place s/a/b/ f',
      'find . -execdir rm {} +',
      'find . -name x -ok rm {} ;',
      'git branch -D old',
      'git branch new-name',
      'git push',
      'cd /x',
      '',
      'env X=1 ls',
    ]
    for (const cmd of others) expect([cmd, isReadOnly('Bash', cmd)]).toEqual([cmd, false])
  })

  test('a quote inside the other kind of quote does not hide the rest of the command', () => {
    expect(isReadOnly('Bash', `grep "don't" f && rm 'x'`)).toBe(false)
    expect(isReadOnly('Bash', `grep 'say "hi"' f; rm x`)).toBe(false)
    expect(isReadOnly('Bash', `grep "don't" f | grep 'say "hi"'`)).toBe(true)
    expect(isReadOnly('Bash', 'grep "a \\" > b" f')).toBe(true)
  })

  test('a long command is read in linear time', () => {
    const began = Date.now()
    expect(isReadOnly('Bash', `cat ${'a.ts '.repeat(100_000)}`)).toBe(true)
    expect(isReadOnly('Bash', `grep "${'x'.repeat(400_000)}`)).toBe(false)
    expect(Date.now() - began < 2000).toBe(true)
  })

  test('a run grows with reads, keeps through an Agent call and ends on any other tool', () => {
    let run = 0
    run = runAfter(run, 'Read')
    run = runAfter(run, 'Bash', 'ls')
    expect(run).toBe(2)
    expect(runAfter(run, 'Agent')).toBe(2)
    expect(runAfter(run, 'Edit')).toBe(0)
    expect(runAfter(run, 'Bash', 'npm test')).toBe(0)
  })
})

describe('stored values', () => {
  test('a counts value from an older or damaged state is filled and clean', () => {
    const odd = fillCounts({ key: 5, spawns: 3, denied: { vague: 2, bogus: 9 }, tokens: -4, tag: 'x', extra: 1 })
    expect(odd.key).toBe(5)
    expect(odd.spawns).toBe(3)
    expect(odd.tokens).toBe(0)
    expect(odd.tag).toBe(0)
    expect(odd.denied).toEqual({ vague: 2, untagged: 0, nested: 0, live: 0, turn: 0, session: 0 })
    expect(Object.keys(odd).sort()).toEqual(Object.keys(emptyCounts()).sort())
    for (const bad of [undefined, null, 'x', 7, [], NaN]) expect(fillCounts(bad)).toEqual(emptyCounts())
  })

  test('counts survive a JSON round trip', () => {
    const c = countDeny(countShape(emptyCounts(7), shapeOf('d', FULL)), 'nested')
    expect(fillCounts(JSON.parse(JSON.stringify(c)))).toStrictEqual(c)
  })

  test('gate, seen and control are filled the same way', () => {
    expect(fillGate({ five: 61, fiveLevel: 9, tokenLevel: -1, seven: 'x' })).toEqual({ five: 61, fiveLevel: 2, tokenLevel: 0 })
    expect(fillGate(null)).toEqual(emptyGate())
    expect(fillSeen(['a', 3, 'b'])).toEqual(['a', 'b'])
    expect(fillSeen('x')).toEqual([])
    expect(fillSeen(Array.from({ length: 90 }, (_, i) => `k${i}`))).toHaveLength(40)
    expect(fillControl(undefined)).toEqual({ on: true })
    expect(fillControl({ on: false })).toEqual({ on: false })
    expect(fillControl({ on: 'no' })).toEqual({ on: true })
  })

  test('options fall back to the defaults for a value of the wrong kind', () => {
    expect(configOf({})).toEqual(DEFAULTS)
    expect(configOf({ nudgeRun: 'x', maxLive: null, maxTurn: '', maxSession: [], normalise: 'yes', warnTokens: NaN, alertTokens: Infinity })).toEqual(DEFAULTS)
    expect(configOf({ nudgeRun: 0, maxLive: 0, normalise: false }).nudgeRun).toBe(0)
    expect(configOf({ maxLive: 3 }).maxLive).toBe(3)
  })

  test('0 or less turns a count off, and a number written as text is read as that number', () => {
    const off = configOf({ maxLive: -1, maxTurn: -0.5, maxSession: '-1', nudgeRun: 0, warnTokens: '0', warnWindow: -80 })
    expect([off.maxLive, off.maxTurn, off.maxSession, off.nudgeRun, off.warnTokens, off.warnWindow]).toEqual([0, 0, 0, 0, 0, 0])
    expect(capCheck(999, 999, 999, off)).toBeUndefined()
    const text = configOf({ maxLive: '12', maxTurn: ' 3 ', alertTokens: '1e6', alertWindow: '95.5' })
    expect([text.maxLive, text.maxTurn, text.alertTokens, text.alertWindow]).toEqual([12, 3, 1_000_000, 95.5])
    expect(configOf({ maxLive: '12 agents', maxTurn: true }).maxLive).toBe(DEFAULTS.maxLive)
    expect(configOf({ maxTurn: true }).maxTurn).toBe(DEFAULTS.maxTurn)
  })

  test('sums add every field and keep the denied kinds apart', () => {
    const a = countDeny(emptyCounts(1), 'live')
    const b = { ...countDeny(emptyCounts(2), 'nested'), spawns: 4, tokens: 10 }
    const total = sumCounts([a, b])
    expect(total.spawns).toBe(4)
    expect(total.tokens).toBe(10)
    expect(total.denied.live).toBe(1)
    expect(total.denied.nested).toBe(1)
    expect(total.key).toBe(0)
  })
})

describe('the session the counts belong to', () => {
  const some = (key: number, spawns: number): ReturnType<typeof emptyCounts> => ({ ...emptyCounts(key), spawns, checked: spawns, tag: spawns })

  test('counts of this session stay as they are', () => {
    const had = some(41, 3)
    expect(countsFor(had, 41, some(41, 9))).toBe(had)
  })

  test('a state with no key takes the stored counts back, and keeps what it counted meanwhile', () => {
    expect(countsFor(emptyCounts(), 41, undefined)).toEqual(emptyCounts(41))
    expect(countsFor(emptyCounts(), 41, some(41, 25))).toEqual(some(41, 25))
    const early = { ...emptyCounts(), tokens: 10, denied: { ...emptyCounts().denied, live: 1 } }
    const back = countsFor(early, 41, some(41, 25))
    expect([back.key, back.spawns, back.tokens, back.denied.live]).toEqual([41, 25, 10, 1])
    expect(countsFor(early, 41, undefined)).toEqual({ ...early, key: 41 })
  })

  test('counts of another session give way to this session\'s stored counts, or to none', () => {
    expect(countsFor(some(7, 4), 41, undefined)).toEqual(emptyCounts(41))
    expect(countsFor(some(7, 4), 41, some(41, 2))).toEqual(some(41, 2))
    expect(countsFor(some(7, 4), 41, some(40, 2)).key).toBe(41)
  })

  test('the gate starts at the token level the session\'s total already reached', () => {
    const cfg = { warnTokens: 2_500_000, alertTokens: 5_000_000 }
    expect(gateWith(emptyGate(), { ...emptyCounts(1), tokens: 3_000_000 }, cfg)).toEqual({ fiveLevel: 0, tokenLevel: 1 })
    expect(gateWith(emptyGate(), { ...emptyCounts(1), tokens: 6_000_000 }, cfg).tokenLevel).toBe(2)
    expect(gateWith({ fiveLevel: 1, tokenLevel: 2, five: 85 }, emptyCounts(1), cfg)).toEqual({ fiveLevel: 1, tokenLevel: 2, five: 85 })
    expect(gateWith(emptyGate(), { ...emptyCounts(1), tokens: 9_000_000 }, { warnTokens: 0, alertTokens: 0 }).tokenLevel).toBe(0)
  })

  test('the kept sessions are this one and then the newest others, thirty in all', () => {
    const stored = [...Array.from({ length: 40 }, (_, i) => storeKey(i + 1)), 'other', 'score:x', 'score:-3', 'score:0']
    const keys = sessionKeys(stored, 100)
    expect(keys.slice(0, 3)).toEqual([100, 40, 39])
    expect(keys).toHaveLength(41)
    expect(KEEP_SESSIONS).toBe(30)
    expect(keys.slice(KEEP_SESSIONS)).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1])
    // An old session that was resumed is still the one that is kept.
    expect(sessionKeys(stored, 1).slice(0, 2)).toEqual([1, 40])
    expect(sessionKeys(stored, 1)).toHaveLength(40)
    expect(sessionKeys(stored, 0).slice(0, 2)).toEqual([40, 39])
    expect(storeKey(41)).toBe('score:41')
  })
})

describe('who counts as a subagent', () => {
  test('a fork and a teammate are not counted, any other agent type is', () => {
    for (const type of ['general-purpose', 'Explore', 'delegate:scout', 'statslab:stats-planner', undefined]) expect(isCounted({ type })).toBe(true)
    expect(isCounted({ type: 'fork' })).toBe(false)
    expect(isCounted({ type: 'teammate', teammateId: 'x@team' })).toBe(false)
    expect(isCounted({ type: 'reviewer', teammateId: 'x@team', kind: 'in_process_teammate' })).toBe(false)
    expect(isCounted({ type: 'reviewer', kind: 'in_process_teammate' })).toBe(false)
  })

  test('running and pending rows are live, the rest are not', () => {
    for (const status of ['running', 'pending']) expect(isLive({ type: 'Explore', status })).toBe(true)
    for (const status of ['waiting', 'idle', 'completed', 'failed', 'killed', undefined]) expect(isLive({ type: 'Explore', status })).toBe(false)
    expect(isLive({ type: 'fork', status: 'running' })).toBe(false)
    expect(isLive({ type: 'teammate', teammateId: 'x@team', status: 'running' })).toBe(false)
  })

  test('a blank answer counts only when the turn ended on its own', () => {
    expect(endedBlank({ reason: 'answer', isAborted: false, answer: '' })).toBe(true)
    expect(endedBlank({ reason: 'answer', isAborted: false, answer: ' . ' })).toBe(true)
    expect(endedBlank({ answer: '' })).toBe(true)
    expect(endedBlank({ reason: 'answer', isAborted: false, answer: 'RESULT: 7' })).toBe(false)
    for (const reason of ['aborted', 'error', 'refusal']) expect(endedBlank({ reason, isAborted: false, answer: '' })).toBe(false)
    expect(endedBlank({ reason: 'answer', isAborted: true, answer: '' })).toBe(false)
    expect(endedBlank({ reason: 'answer', answer: 7 })).toBe(true)
  })
})

describe('warnings', () => {
  const cfg = { warnTokens: 2_500_000, alertTokens: 5_000_000, warnWindow: 80, alertWindow: 92 }

  test('each level shows once and a toast never denies anything', () => {
    let gate = emptyGate()
    let r = gateAfter(gate, { five: 79, tokens: 0 }, cfg)
    expect(r.toasts).toEqual([])
    gate = r.gate
    r = gateAfter(gate, { five: 83, tokens: 0 }, cfg)
    expect(r.toasts).toHaveLength(1)
    expect(r.toasts[0]).toMatch(/83%/)
    gate = r.gate
    r = gateAfter(gate, { five: 85, tokens: 0 }, cfg)
    expect(r.toasts).toEqual([])
    r = gateAfter(r.gate, { five: 95, tokens: 0 }, cfg)
    expect(r.toasts).toHaveLength(1)
    expect(r.toasts[0]).toMatch(/last of it/)
  })

  test('the window level comes back after the window falls under its warning', () => {
    const up = gateAfter(emptyGate(), { five: 90, tokens: 0 }, cfg)
    const down = gateAfter(up.gate, { five: 10, tokens: 0 }, cfg)
    expect(down.gate.fiveLevel).toBe(0)
    expect(gateAfter(down.gate, { five: 81, tokens: 0 }, cfg).toasts).toHaveLength(1)
  })

  test('the token level only rises', () => {
    const a = gateAfter(emptyGate(), { tokens: 2_600_000 }, cfg)
    expect(a.toasts[0]).toMatch(/2\.6M tokens/)
    const b = gateAfter(a.gate, { tokens: 100 }, cfg)
    expect(b.gate.tokenLevel).toBe(1)
    expect(b.toasts).toEqual([])
    expect(gateAfter(b.gate, { tokens: 5_100_000 }, cfg).toasts[0]).toMatch(/alert/)
  })

  test('a limit of 0 is off, and a missing window shows nothing', () => {
    const off = { warnTokens: 0, alertTokens: 0, warnWindow: 0, alertWindow: 0 }
    expect(gateAfter(emptyGate(), { five: 99, tokens: 99_000_000 }, off).toasts).toEqual([])
    expect(gateAfter(emptyGate(), { tokens: 0 }, cfg).toasts).toEqual([])
  })

  test('tokens count input, cache writes and output, and not cache reads', () => {
    expect(tokensOf({ input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 100 })).toBe(115)
    expect(tokensOf({ input_tokens: NaN, output_tokens: -3, cache_creation_input_tokens: 2 })).toBe(2)
    expect(fmtTokens(2_540_000)).toBe('2.5M')
    expect(fmtTokens(48_200)).toBe('48k')
    expect(fmtTokens(12)).toBe('12')
  })

  test('an empty answer is blank or a stray mark, and a short real answer is not', () => {
    expect(isEmptyAnswer('')).toBe(true)
    expect(isEmptyAnswer('   ')).toBe(true)
    expect(isEmptyAnswer(' . ')).toBe(true)
    expect(isEmptyAnswer('RESULT: 7')).toBe(false)
    expect(isEmptyAnswer('none')).toBe(false)
  })
})

describe('thresholds', () => {
  test('a level starts exactly at its limit', () => {
    expect(levelOf(79.99, 80, 92)).toBe(0)
    expect(levelOf(80, 80, 92)).toBe(1)
    expect(levelOf(91.99, 80, 92)).toBe(1)
    expect(levelOf(92, 80, 92)).toBe(2)
    expect(levelOf(2_499_999, 2_500_000, 5_000_000)).toBe(0)
    expect(levelOf(2_500_000, 2_500_000, 5_000_000)).toBe(1)
    expect(levelOf(5_000_000, 2_500_000, 5_000_000)).toBe(2)
    expect(levelOf(undefined, 80, 92)).toBe(0)
    expect(levelOf(50, 0, 0)).toBe(0)
  })

  test('the memory of denied tasks holds the newest 40, one step at a time', () => {
    let seen: string[] = []
    for (let i = 1; i <= 100; i += 1) {
      seen = remember(seen, `k${i}`)
      expect(seen).toHaveLength(Math.min(i, 40))
      expect(seen[seen.length - 1]).toBe(`k${i}`)
      expect(seen[0]).toBe(`k${Math.max(1, i - 39)}`)
    }
  })
})

describe('the score and the command', () => {
  test('no data gives no number, and each part is a share', () => {
    expect(scoreOf(emptyCounts())).toEqual({ shape: undefined, decision: undefined, parallel: undefined, headline: undefined })
    const c = { ...emptyCounts(), checked: 10, tag: 5, scope: 10, done: 0, ret: 5, nospawn: 0, triggers: 4, triggersDelegated: 1, multi: 2, multiParallel: 2 }
    const s = scoreOf(c)
    expect(s.shape).toBe(40)
    expect(s.decision).toBe(25)
    expect(s.parallel).toBe(100)
    expect(s.headline).toBe(55)
  })

  test('the score text names every part and says when there is nothing yet', () => {
    expect(scoreText(emptyCounts(), 'this session')).toContain('no data yet')
    const text = scoreText({ ...emptyCounts(), checked: 2, tag: 1, triggers: 2, triggersDelegated: 1 }, 'this session')
    expect(text).toMatch(/Shape \d+%/)
    expect(text).toMatch(/1 of 2 read-heavy turns/)
    expect(text).toMatch(/Denied: vague 0/)
  })

  test('the status says the version, the caps and that nothing is denied for tokens or the window', () => {
    const text = statusText({ counts: emptyCounts(), gate: { fiveLevel: 0, tokenLevel: 0, five: 41.4 }, isOn: true, live: 2, config: DEFAULTS })
    expect(text).toContain(`delegate ${VERSION}: on`)
    expect(text).toContain('8 at once, 16 a turn, 25 a session')
    expect(text).toContain('Nudge after 6 read-only calls in a row')
    expect(text).toContain('Five-hour window 41%')
    expect(text).toContain('nothing is denied for tokens or the window')
    expect(statusText({ counts: emptyCounts(), gate: emptyGate(), isOn: false, live: 0, config: { ...DEFAULTS, maxLive: 0 } })).toContain('off. ')
    expect(statusText({ counts: emptyCounts(), gate: emptyGate(), isOn: true, live: 0, config: { ...DEFAULTS, nudgeRun: 0 } })).toContain('Nudge off.')
    expect(statusText({ counts: emptyCounts(), gate: emptyGate(), isOn: true, live: 0, config: { ...DEFAULTS, nudge: false } })).toContain('Nudge off.')
  })

  test('a rank for every score, and the next one up', () => {
    expect(RANKS.map(rank => rank.title)).toEqual(['Intern', 'Inbetweener', 'Key Animator', 'Director', 'Showrunner'])
    expect(rankOf(undefined)).toBeUndefined()
    const titles = (score: number): (string | undefined)[] => [rankOf(score)?.rank.title, rankOf(score)?.next?.title]
    expect(titles(0)).toEqual(['Intern', 'Inbetweener'])
    expect(titles(39)).toEqual(['Intern', 'Inbetweener'])
    expect(titles(40)).toEqual(['Inbetweener', 'Key Animator'])
    expect(titles(59)).toEqual(['Inbetweener', 'Key Animator'])
    expect(titles(60)).toEqual(['Key Animator', 'Director'])
    expect(titles(74)).toEqual(['Key Animator', 'Director'])
    expect(titles(GOOD_SCORE)).toEqual(['Director', 'Showrunner'])
    expect(titles(89)).toEqual(['Director', 'Showrunner'])
    expect(titles(90)).toEqual(['Showrunner', undefined])
    expect(titles(100)).toEqual(['Showrunner', undefined])
    for (let i = 1; i < RANKS.length; i += 1) expect((RANKS[i]?.from ?? 0) > (RANKS[i - 1]?.from ?? 0)).toBe(true)
    for (let score = 0; score <= 100; score += 1) expect(rankOf(score)?.rank.from ?? 101).toBeLessThanOrEqual(score)
  })

  test('a streak is the newest sessions in a row with a good score; a session with no score is passed over', () => {
    const good = (key: number) => ({ ...emptyCounts(key), checked: 4, tag: 4, scope: 4, done: 4, ret: 4, nospawn: 3 })
    const poor = (key: number) => ({ ...emptyCounts(key), checked: 4, tag: 1 })
    expect(scoreOf(good(1)).headline).toBe(95)
    expect(scoreOf(poor(1)).headline).toBe(5)
    expect(streakOf([])).toBe(0)
    expect(streakOf([emptyCounts(1), emptyCounts(2)])).toBe(0)
    expect(streakOf([good(1)])).toBe(1)
    expect(streakOf([good(1), good(2), good(3)])).toBe(3)
    expect(streakOf([good(3), good(1), good(2)])).toBe(3)
    expect(streakOf([good(1), poor(2), good(3), good(4)])).toBe(2)
    expect(streakOf([good(1), good(2), poor(3)])).toBe(0)
    expect(streakOf([good(1), emptyCounts(2), good(3), emptyCounts(4)])).toBe(2)
    const edge = (key: number, tag: number) => ({ ...emptyCounts(key), checked: 100, tag, scope: tag, done: tag, ret: tag, nospawn: tag })
    expect(streakOf([edge(1, GOOD_SCORE)])).toBe(1)
    expect(streakOf([edge(1, GOOD_SCORE - 1)])).toBe(0)
  })

  test('the score text carries the rank line, with the streak when it is known', () => {
    expect(rankText(undefined)).toBe('Rank: none yet.')
    expect(rankText(82)).toBe('Rank: Director (Showrunner at 90).')
    expect(rankText(95, 3)).toBe('Rank: Showrunner (the top rank), streak 3 (stored sessions in a row at 75 or more).')
    expect(rankText(undefined, 0)).toBe('Rank: none yet, streak 0 (stored sessions in a row at 75 or more).')
    const counts = { ...emptyCounts(), checked: 2, tag: 2, scope: 2, done: 2, ret: 2, nospawn: 0 }
    const lines = scoreText(counts, 'this session', 4).split('\n')
    expect(lines[0]).toBe('Delegation score, this session: 80/100')
    expect(lines[1]).toBe('Rank: Director (Showrunner at 90), streak 4 (stored sessions in a row at 75 or more).')
    expect(scoreText(counts, 'this session').split('\n')[1]).toBe('Rank: Director (Showrunner at 90).')
    expect(statusText({ counts, gate: emptyGate(), isOn: true, live: 0, config: DEFAULTS, streak: 2 })).toContain('Rank: Director (Showrunner at 90), streak 2')
  })

  test('the words after /delegate', () => {
    expect(parseArgs('')).toEqual({ kind: 'status' })
    expect(parseArgs(' STATUS ')).toEqual({ kind: 'status' })
    expect(parseArgs('score')).toEqual({ kind: 'score', isAll: false })
    expect(parseArgs('score all')).toEqual({ kind: 'score', isAll: true })
    expect(parseArgs('on')).toEqual({ kind: 'on' })
    expect(parseArgs('off')).toEqual({ kind: 'off' })
    expect(parseArgs('reset')).toEqual({ kind: 'reset' })
    expect(parseArgs('banana').kind).toBe('bad')
  })
})

describe('seeded fuzz of the judgement', () => {
  /** A small linear congruential generator, so a failure replays. */
  function lcg(seed: number): () => number {
    let s = seed >>> 0
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0
      return s / 4294967296
    }
  }
  const PARTS = {
    tag: '[difficulty: careful]',
    scope: 'Do not edit any file.',
    done: 'Done when the list is complete.',
    ret: 'Return format: a table, under 150 words.',
    nospawn: 'Do not spawn agents.',
    anchor: 'Look at /home/me/proj/src/a.ts and `parseArgs`.',
  } as const
  const TYPES = [undefined, 'general-purpose', 'Explore', 'Plan', 'fork', 'delegate:scout', 'statslab:stats-planner']

  test('over 4000 random briefs: the verdict is consistent, the rewrite is idempotent and no text is invented', () => {
    const rand = lcg(20261008)
    for (let i = 0; i < 4000; i += 1) {
      const chosen = (Object.keys(PARTS) as (keyof typeof PARTS)[]).filter(() => rand() < 0.5)
      const filler = 'word '.repeat(Math.floor(rand() * 60))
      const prompt = [...chosen.map(k => PARTS[k]), filler].join('\n').trim() || 'x'
      const type = TYPES[Math.floor(rand() * TYPES.length)]
      const desc = `task ${Math.floor(rand() * 5)}`
      const seen = rand() < 0.3 ? [briefKey(type, desc, prompt)] : []
      const isNested = rand() < 0.2
      const callerType = rand() < 0.5 ? 'Explore' : 'gsd-executor'
      const out = judgeSpawn({ type, description: desc, prompt }, ctx({ isNested, callerType, seen }))
      const v = out.verdict
      const judged = isGeneric(type) && type !== 'fork'
      const isBlocked = isNested && callerType === 'Explore'
      if (isBlocked) {
        expect(v.kind === 'deny' && v.why).toBe('nested')
        continue
      }
      if (!judged) {
        expect(v.kind).toBe('pass')
        expect(out.shape).toBeUndefined()
        continue
      }
      if (v.kind === 'deny') {
        expect(v.why).not.toBe('nested')
        {
          expect(out.key).toBe(briefKey(type, desc, prompt))
          expect(seen).toHaveLength(0)
        }
        expect(v.reason.length > 40).toBe(true)
      } else if (v.kind === 'rewrite') {
        expect(v.prompt.startsWith(prompt.replace(/\s+$/, ''))).toBe(true)
        const again = judgeSpawn({ type, description: desc, prompt: v.prompt }, ctx({ seen: [briefKey(type, desc, v.prompt)] }))
        expect(again.verdict.kind).toBe('pass')
        const extra = v.prompt.slice(prompt.replace(/\s+$/, '').length)
        expect(extra.includes(desc)).toBe(false)
      } else {
        expect(shapeOf(desc, prompt).ret && shapeOf(desc, prompt).done && shapeOf(desc, prompt).nospawn).toBe(true)
      }
    }
  })

  test('the score stays between 0 and 100 for any counts', () => {
    const rand = lcg(7)
    for (let i = 0; i < 500; i += 1) {
      const n = (): number => Math.floor(rand() * 20)
      const checked = n()
      const c = { ...emptyCounts(), checked, tag: Math.min(checked, n()), scope: Math.min(checked, n()), done: Math.min(checked, n()), ret: Math.min(checked, n()), nospawn: Math.min(checked, n()) }
      const s = scoreOf(c)
      for (const v of [s.shape, s.headline]) if (v !== undefined) expect(v >= 0 && v <= 100).toBe(true)
    }
  })
})
