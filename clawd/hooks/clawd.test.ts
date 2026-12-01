import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine, MockClock } from 'claude-code/testing'
import type { On, RenderElement } from 'claude-code'

import type { Scene } from '../types'
import {
  HEAVY_AT,
  HOLD_MS,
  OOPS_MS,
  REACT_MS,
  RELAX_MS,
  SLEEP_AFTER_MS,
  TOOL_FRESH_MS,
  WAIT_DELAY_MS,
  bashOutcome,
  commandsOf,
  endOf,
  isCommit,
  isHeavyLoad,
  isPointDue,
  isTestRun,
  isUrgent,
  nextChange,
  pointOf,
  reactionOf,
  reactionTo,
  sceneFor,
  soundFor,
  toolScene,
} from './mood'
import { ALT, DONE_MS, SCENES, sceneSvg } from './scene'

const T0 = Date.parse('2026-10-20T12:00:00Z')

const BAND = {
  hasSurvey: false,
  isWorking: false,
  maxRows: 6,
  bodyColumns: 110,
  scroll: { offset: 0, bodyRows: 5 },
  view: {},
} as const

type World = {
  clock: MockClock
  verdict: 'allow' | 'ask'
  inTool: (() => Promise<void>) | undefined
  /** What the person answers an ask, and what runs while it is open. */
  answer: 'allow' | 'deny'
  whileAsked: (() => Promise<void>) | undefined
  /** What the tool answers. */
  result: Record<string, unknown>
  /** The context as `$.session.usage` reads it: the fill, the window, the auto-compact threshold. */
  usage: { tokens?: number; window: number; threshold?: number }
  /** The `breakdown` argument of every `$.session.usage` call. */
  usageArgs: (string | undefined)[]
  /** The asset of every clip played. */
  clips: (string | undefined)[]
  audioFails: boolean
}

/** The engine beneath the mod: it answers each event the mod hooks and each call it makes. */
function engine(on: On): World {
  const world: World = {
    clock: mock.clock(on, { now: T0 }),
    verdict: 'allow',
    inTool: undefined,
    answer: 'deny',
    whileAsked: undefined,
    result: { result: 'ok' },
    usage: { window: 200_000, threshold: 160_000 },
    usageArgs: [],
    clips: [],
    audioFails: false,
  }
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_$, e) => ({ text: e.answer }))
  on('tool.check', () => ({ decision: world.verdict }))
  on('classic.PermissionRequest', async () => {
    if (world.whileAsked) await world.whileAsked()

    return { decision: { behavior: world.answer } } as never
  })
  on('tool.call', async () => {
    if (world.inTool) await world.inTool()

    return world.result as never
  })
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  on('session.usage', (_$, e) => {
    world.usageArgs.push(e.breakdown)
    const { tokens, window, threshold } = world.usage
    const breakdown = e.breakdown === undefined ? {} : { breakdown: threshold === undefined ? {} : { autoCompactThreshold: threshold } }

    return { value: { startedAt: 1, context: { window, ...(tokens === undefined ? {} : { tokens }), ...breakdown }, rateLimits: [] } } as never
  })
  on('audio.play', (_$, e) => {
    world.clips.push(e.clip.asset)
    if (world.audioFails) throw new Error('no player')

    return { value: undefined }
  })
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Text } = $.ui.resolve(e)

    return h(Text, null, 'ENGINE BAND') as RenderElement
  })

  return world
}

const startTurn = ($: Engine, agentId?: string) =>
  $.turn.start({ text: '', turnId: 't1', ...(agentId ? { agentId } : {}) } as never)

const endTurn = ($: Engine, fields: Record<string, unknown> = {}) =>
  $.turn.complete({ answer: 'x', durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer', ...fields } as never)

const callTool = ($: Engine, tool: string, id: string, agentId?: string) =>
  $.tool.call({ tool, tool_use_id: id, ...(agentId ? { agentId } : {}) } as never)

const bash = ($: Engine, command: string, id: string, agentId?: string) =>
  $.tool.call({ tool: 'Bash', command, tool_use_id: id, ...(agentId ? { agentId } : {}) } as never)

/** The engine's measure after a main turn, from the world's usage. */
const measure = ($: Engine, world: World) => {
  const { tokens, window } = world.usage

  return $.session.measure({ context: { window, ...(tokens === undefined ? {} : { tokens }) }, rateLimits: [], changed: ['context'] } as never)
}

/** The scene the desktop band shows now, by its alt text. */
async function shownOn($: Engine, surface: 'desktop' | 'terminal' = 'desktop', props: object = BAND): Promise<Scene | undefined> {
  const ui = await $.ui.mount({ plugin: 'clawd', surface, component: 'AbovePrompt', props } as never)
  const svg = await ui.find({ type: 'Svg' })
  await ui.unmount()
  const alt = svg?.props['alt']

  return SCENES.find(s => ALT[s] === alt)
}

describe('the scene rules', () => {
  test('tools map to scenes', () => {
    expect(toolScene('Read')).toBe('read')
    expect(toolScene('Grep')).toBe('read')
    expect(toolScene('Bash')).toBe('terminal')
    expect(toolScene('Edit')).toBe('write')
    expect(toolScene('Write')).toBe('write')
    expect(toolScene('WebFetch')).toBe('web')
    expect(toolScene('mcp__Claude_Browser__navigate')).toBe('web')
    expect(toolScene('Agent')).toBe('delegate')
    expect(toolScene('TodoWrite')).toBe('working')
  })

  test('waiting wins over everything once the delay is past', () => {
    const f = { busy: true, tool: { scene: 'read' as const, at: 0 }, waitingSince: 0, agents: 2, doneAt: undefined }
    expect(sceneFor(f, WAIT_DELAY_MS - 1)).toBe('read')
    expect(sceneFor(f, WAIT_DELAY_MS)).toBe('waiting')
  })

  test('a busy turn shows the fresh tool, then delegate or working', () => {
    const f = { busy: true, tool: { scene: 'terminal' as const, at: 0 }, agents: 0 }
    expect(sceneFor(f, 1)).toBe('terminal')
    expect(sceneFor(f, TOOL_FRESH_MS)).toBe('working')
    expect(sceneFor({ ...f, agents: 1 }, TOOL_FRESH_MS)).toBe('delegate')
  })

  test('after a turn: done, then relax, then idle; running agents show delegate after the party', () => {
    const f = { busy: false, agents: 0, doneAt: 0 }
    expect(sceneFor(f, 1)).toBe('done')
    expect(sceneFor(f, DONE_MS)).toBe('relax')
    expect(sceneFor(f, DONE_MS + RELAX_MS)).toBe('idle')
    expect(sceneFor({ ...f, agents: 1 }, 1)).toBe('done')
    expect(sceneFor({ ...f, agents: 1 }, DONE_MS)).toBe('delegate')
    expect(sceneFor({ busy: false, agents: 0 }, 5)).toBe('idle')
  })

  test('only a change between two work scenes waits', () => {
    expect(isUrgent('read', 'terminal')).toBe(false)
    expect(isUrgent('read', 'delegate')).toBe(false)
    // The plain working scene gives way at once to the first tool's own scene.
    expect(isUrgent('working', 'read')).toBe(true)
    expect(isUrgent('read', 'waiting')).toBe(true)
    expect(isUrgent('idle', 'working')).toBe(true)
    expect(isUrgent('terminal', 'done')).toBe(true)
    expect(isUrgent(undefined, 'read')).toBe(true)
  })

  test('the next change by time alone', () => {
    expect(nextChange({ busy: false, agents: 0, doneAt: 0 }, 1)).toBe(DONE_MS)
    expect(nextChange({ busy: false, agents: 0, doneAt: 0 }, DONE_MS)).toBe(DONE_MS + RELAX_MS)
    expect(nextChange({ busy: false, agents: 0 }, 1)).toBeUndefined()
    expect(nextChange({ busy: true, agents: 0, tool: { scene: 'read', at: 0 } }, 1)).toBe(TOOL_FRESH_MS)
  })

  test('a shell line is cut at its operators, with quotes kept whole', () => {
    expect(commandsOf('cd app && npm test 2>&1 | tail -5')).toEqual([
      { text: 'cd app', then: '&&' },
      { text: 'npm test 2>&1', then: '|' },
      { text: 'tail -5', then: '' },
    ])
    expect(commandsOf('git commit -m "fix; a && b | c"')).toEqual([{ text: 'git commit -m "fix; a && b | c"', then: '' }])
    expect(commandsOf("echo 'a;b' ; make test;\n")).toEqual([
      { text: "echo 'a;b'", then: ';' },
      { text: 'make test', then: '' },
    ])
    expect(commandsOf('npm test &')).toEqual([{ text: 'npm test', then: '&' }])
    expect(commandsOf('cd app &&\n  npm test || true')).toEqual([
      { text: 'cd app', then: '&&' },
      { text: 'npm test', then: '||' },
      { text: 'true', then: '' },
    ])
    expect(commandsOf('npm \\\n  test &> out.log')).toEqual([{ text: 'npm    test &> out.log', then: '' }])
    expect(commandsOf('')).toEqual([])
  })

  test('test runs and commits are told by their command', () => {
    for (const run of [
      'npm test',
      'npm t',
      'npm run test:unit -- --watch=false',
      'pnpm -r test',
      'yarn test',
      'bun test hooks/',
      'npx jest --coverage',
      'yarn vitest run',
      './node_modules/.bin/jest',
      'pytest -x tests/',
      'python3 -m pytest',
      'uv run pytest',
      'python -m unittest discover',
      'python manage.py test',
      'cargo test --all',
      'cargo nextest run',
      'go test ./...',
      'deno test',
      'dotnet test',
      'make -j4 test',
      './gradlew test',
      'bundle exec rspec',
      'vendor/bin/phpunit',
      'claude plugin test clawd',
      '"$CLAUDE_CODE_EXECPATH" plugin test clawd',
      'CI=1 npm test',
      '(npm test)',
      'time cargo test',
    ]) {
      expect(isTestRun(run), run).toBe(true)
    }
    for (const other of [
      'npm install test-utils',
      'npm run tests-report',
      'npm run build',
      'cat test.log',
      'git commit -m "npm test"',
      'echo pytest',
      'ls tests',
      'jest-codemods',
      'claude plugin validate clawd',
      '',
    ]) {
      expect(isTestRun(other), other).toBe(false)
    }
    for (const commit of ['git commit -m "x"', 'git -C /repo commit -am x', 'git -c user.name=me commit --amend --no-edit', 'GIT_EDITOR=true git commit']) {
      expect(isCommit(commit), commit).toBe(true)
    }
    for (const other of ['git commit --dry-run -m x', 'git commit-tree abc', 'git log --grep commit', 'git status', 'echo git commit']) {
      expect(isCommit(other), other).toBe(false)
    }
  })

  test('a reaction needs a status that is the command\'s own', () => {
    expect(reactionTo('npm test', 'ok')).toBe('cheer')
    expect(reactionTo('npm test', 'error')).toBe('facepalm')
    expect(reactionTo('cd app && npm test', 'ok')).toBe('cheer')
    expect(reactionTo('cd app && npm test', 'error')).toBe('facepalm')
    // A pipe, `;` or `||` after the run hides its status: no cheer for tests that may have failed.
    expect(reactionTo('npm test 2>&1 | tail -20', 'ok')).toBeUndefined()
    expect(reactionTo('npm test 2>&1 | tail -20', 'error')).toBeUndefined()
    expect(reactionTo('npm test; echo done', 'ok')).toBeUndefined()
    expect(reactionTo('npm test || true', 'ok')).toBeUndefined()
    expect(reactionTo('npm test &', 'ok')).toBeUndefined()
    // After an error, which command of an `&&` chain failed is not known.
    expect(reactionTo('npm test && git push', 'error')).toBeUndefined()
    expect(reactionTo('git add -A && git commit -m "x"', 'ok')).toBe('commit')
    expect(reactionTo('git commit -m "x"', 'error')).toBeUndefined()
    expect(reactionTo('git commit -m "x" && git push', 'ok')).toBe('commit')
    // The last of the two counts.
    expect(reactionTo('npm test && git commit -m "x"', 'ok')).toBe('commit')
    expect(reactionTo('git commit -m "x" && npm test', 'ok')).toBe('cheer')
    expect(reactionTo('ls', 'ok')).toBeUndefined()
  })

  test('how a Bash call ended, and that only Bash has reactions', () => {
    expect(bashOutcome({ result: { stdout: '', stderr: '', interrupted: false } })).toBe('ok')
    expect(bashOutcome({ result: 'Exit code 1', isError: true })).toBe('error')
    expect(bashOutcome({ deny: 'no' })).toBeUndefined()
    expect(bashOutcome({ result: { stdout: '', stderr: '', interrupted: true } })).toBeUndefined()
    expect(bashOutcome({ result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1' } })).toBeUndefined()
    expect(reactionOf({ tool: 'Bash', command: 'npm test' }, { result: 'ok' })).toBe('cheer')
    expect(reactionOf({ tool: 'Bash', command: 'npm test' }, { result: 'x', isError: true })).toBe('facepalm')
    expect(reactionOf({ tool: 'Bash', command: 'npm test' }, { deny: 'no' })).toBeUndefined()
    expect(reactionOf({ tool: 'Read', command: 'npm test' }, { result: 'ok' })).toBeUndefined()
    expect(reactionOf({ tool: 'Bash' }, { result: 'ok' })).toBeUndefined()
  })

  test('in a turn: waiting beats a reaction, a reaction beats the tool for REACT_MS', () => {
    const f = { busy: true, agents: 0, tool: { scene: 'terminal' as const, at: 0 }, reaction: { scene: 'cheer' as const, at: 1000 } }
    expect(sceneFor(f, 1000)).toBe('cheer')
    expect(sceneFor(f, 1000 + REACT_MS - 1)).toBe('cheer')
    expect(sceneFor(f, 1000 + REACT_MS)).toBe('terminal')
    expect(sceneFor({ ...f, waitingSince: 1000 }, 1000 + WAIT_DELAY_MS)).toBe('waiting')
    // A turn's end drops the reaction (the hook does); should one be left, the party still wins.
    expect(sceneFor({ ...f, busy: false, doneAt: 1500 }, 1600)).toBe('done')
    expect(nextChange({ busy: true, agents: 0, reaction: { scene: 'commit', at: 1000 } }, 1001)).toBe(1000 + REACT_MS)
    // A reaction is a scene of the turn: it waits out HOLD_MS as a tool scene does.
    expect(isUrgent('terminal', 'cheer')).toBe(false)
    expect(isUrgent('facepalm', 'terminal')).toBe(false)
    expect(isUrgent('working', 'commit')).toBe(true)
    expect(isUrgent('cheer', 'done')).toBe(true)
  })

  test('the plain working scene carries the backpack while the context is heavy', () => {
    const f = { busy: true, agents: 0, isHeavy: true }
    expect(sceneFor(f, 1)).toBe('backpack')
    expect(sceneFor({ ...f, isHeavy: false }, 1)).toBe('working')
    expect(sceneFor({ ...f, tool: { scene: 'working' as const, at: 0 } }, 1)).toBe('backpack')
    expect(sceneFor({ ...f, tool: { scene: 'read' as const, at: 0 } }, 1)).toBe('read')
    expect(sceneFor({ ...f, agents: 1 }, 1)).toBe('delegate')
    expect(sceneFor({ ...f, busy: false }, 1)).toBe('idle')
    // Like working, the backpack gives way at once to the first tool's own scene.
    expect(isUrgent('backpack', 'read')).toBe(true)
    expect(isUrgent('read', 'backpack')).toBe(false)
  })

  test('the context is heavy from HEAVY_AT of the compaction point', () => {
    expect(pointOf({ window: 200_000, breakdown: { autoCompactThreshold: 160_000 } })).toEqual({ tokens: 160_000, window: 200_000 })
    // With auto-compact off the window itself is the point.
    expect(pointOf({ window: 200_000, breakdown: {} })).toEqual({ tokens: 200_000, window: 200_000 })
    const point = { tokens: 160_000, window: 200_000 }
    expect(isHeavyLoad({ tokens: HEAVY_AT * 160_000 - 1, window: 200_000 }, point)).toBe(false)
    expect(isHeavyLoad({ tokens: HEAVY_AT * 160_000, window: 200_000 }, point)).toBe(true)
    // No reading yet (a fresh session, or one just compacted), or no point: not heavy.
    expect(isHeavyLoad({ window: 200_000 }, point)).toBe(false)
    expect(isHeavyLoad({ tokens: 199_000, window: 200_000 }, undefined)).toBe(false)
    expect(isPointDue({ tokens: 10, window: 200_000 }, undefined)).toBe(true)
    expect(isPointDue({ window: 200_000 }, undefined)).toBe(false)
    expect(isPointDue({ tokens: 10_000, window: 200_000 }, point)).toBe(false)
    expect(isPointDue({ tokens: 80_000, window: 200_000 }, point)).toBe(true)
    expect(isPointDue({ tokens: 10_000, window: 1_000_000 }, point)).toBe(true)
  })

  test('after an error or a refusal: oops, then idle; an abort shows nothing', () => {
    expect(endOf('answer', false)).toBe('done')
    expect(endOf('error', false)).toBe('oops')
    expect(endOf('refusal', false)).toBe('oops')
    expect(endOf('aborted', true)).toBeUndefined()
    expect(endOf('error', true)).toBeUndefined()
    const f = { busy: false, agents: 0, oopsAt: 0, activeAt: 0 }
    expect(sceneFor(f, 1)).toBe('oops')
    expect(sceneFor(f, OOPS_MS)).toBe('idle')
    expect(sceneFor({ ...f, agents: 1 }, 1)).toBe('oops')
    expect(sceneFor({ ...f, agents: 1 }, OOPS_MS)).toBe('delegate')
    expect(nextChange(f, 1)).toBe(OOPS_MS)
  })

  test('after a long idle: sleep, counted from the end of relaxing', () => {
    const quiet = { busy: false, agents: 0, activeAt: 0 }
    expect(sceneFor(quiet, SLEEP_AFTER_MS - 1)).toBe('idle')
    expect(sceneFor(quiet, SLEEP_AFTER_MS)).toBe('sleep')
    expect(nextChange(quiet, 1)).toBe(SLEEP_AFTER_MS)
    const partied = { ...quiet, doneAt: 0 }
    expect(sceneFor(partied, DONE_MS + RELAX_MS + SLEEP_AFTER_MS - 1)).toBe('idle')
    expect(sceneFor(partied, DONE_MS + RELAX_MS + SLEEP_AFTER_MS)).toBe('sleep')
    expect(nextChange(partied, DONE_MS + RELAX_MS)).toBe(DONE_MS + RELAX_MS + SLEEP_AFTER_MS)
    // Anything going on keeps Clawd awake.
    expect(sceneFor({ ...quiet, busy: true }, SLEEP_AFTER_MS)).toBe('working')
    expect(sceneFor({ ...quiet, agents: 1 }, SLEEP_AFTER_MS)).toBe('delegate')
    expect(sceneFor({ ...quiet, waitingSince: 0 }, SLEEP_AFTER_MS)).toBe('waiting')
    expect(sceneFor({ ...quiet, activeAt: SLEEP_AFTER_MS - 5 }, SLEEP_AFTER_MS)).toBe('idle')
  })

  test('the sounds go with the party and the waiting only', () => {
    expect(soundFor('done')).toBe('done')
    expect(soundFor('waiting')).toBe('needs-you')
    for (const s of SCENES) if (s !== 'done' && s !== 'waiting') expect(soundFor(s), s).toBeUndefined()
  })
})

describe('the drawings', () => {
  for (const s of SCENES) {
    test(`${s} is a small, static-safe SVG`, () => {
      const svg = sceneSvg(s)
      expect(svg.startsWith('<svg ')).toBe(true)
      expect(svg.length < 131072).toBe(true)
      expect(/script|on[a-z]+=|href=["']http/i.test(svg)).toBe(false)
      // A CSS transform would replace a placing transform attribute on the same element.
      expect(/<g transform="[^"]*" style=/.test(svg)).toBe(false)
      // Every animation names a track the style defines.
      for (const m of svg.matchAll(/animation:([a-z0-9]+)/g)) if (m[1] !== 'none') expect(svg.includes(`@keyframes ${m[1]}{`)).toBe(true)
      expect(sceneSvg(s)).toBe(svg)
    })
  }

  test('every scene has its own alt text, and reduced motion stops them all', () => {
    expect(new Set(SCENES.map(s => ALT[s])).size).toBe(SCENES.length)
    for (const s of SCENES) {
      expect(ALT[s].startsWith('Clawd '), s).toBe(true)
      expect(sceneSvg(s).includes('@media (prefers-reduced-motion:reduce){*{animation:none!important}}'), s).toBe(true)
      // Motion is CSS only: no SMIL, which reduced motion would not stop.
      expect(/<animate|<set /.test(sceneSvg(s)), s).toBe(false)
    }
  })
})

describe('the hooks', () => {
  test('a main turn shows working, then the tool, then the party, relax and idle', async ($, on) => {
    const world = engine(on)
    await $.session.start({ cwd: '/w' } as never)
    expect(await shownOn($)).toBe('idle')
    await startTurn($)
    expect(await shownOn($)).toBe('working')
    await callTool($, 'Read', 'u1')
    expect(await shownOn($)).toBe('read')
    await endTurn($)
    expect(await shownOn($)).toBe('done')
    await world.clock.advance(DONE_MS + 100)
    expect(await shownOn($)).toBe('relax')
    await world.clock.advance(RELAX_MS)
    expect(await shownOn($)).toBe('idle')
  })

  test('tool scenes inside one turn change at most every HOLD_MS', async ($, on) => {
    const world = engine(on)
    await startTurn($)
    await callTool($, 'Read', 'u1')
    await world.clock.advance(HOLD_MS + 1)
    await callTool($, 'Bash', 'u2')
    expect(await shownOn($)).toBe('terminal')
    await world.clock.advance(500)
    await callTool($, 'Edit', 'u3')
    expect(await shownOn($)).toBe('terminal')
    await world.clock.advance(HOLD_MS)
    expect(await shownOn($)).toBe('write')
  })

  test('an aborted turn goes straight to idle', async ($, on) => {
    engine(on)
    await startTurn($)
    await endTurn($, { isAborted: true, reason: 'aborted' })
    expect(await shownOn($)).toBe('idle')
  })

  test('a question to the person shows waiting while it is open', async ($, on) => {
    const world = engine(on)
    await startTurn($)
    let seen: Scene | undefined
    world.inTool = async () => {
      seen = await shownOn($)
    }
    await callTool($, 'AskUserQuestion', 'q1')
    expect(seen).toBe('waiting')
    expect(await shownOn($)).toBe('working')
  })

  test('an ask verdict shows waiting after the delay, and the verdict passes on unchanged', async ($, on) => {
    const world = engine(on)
    await startTurn($)
    world.verdict = 'ask'
    const verdict = await $.tool.check({ tool: 'Bash', input: { command: 'ls' }, tool_use_id: 'c1' } as never)
    expect((verdict as { decision: string }).decision).toBe('ask')
    expect(await shownOn($)).toBe('working')
    await world.clock.advance(WAIT_DELAY_MS + 10)
    expect(await shownOn($)).toBe('waiting')
    await endTurn($)
    expect(await shownOn($)).toBe('done')
  })

  test('a running subagent shows delegate after the party, and its end lets Clawd relax', async ($, on) => {
    const world = engine(on)
    await startTurn($)
    await startTurn($, 'a1')
    await endTurn($)
    await world.clock.advance(DONE_MS + 100)
    expect(await shownOn($)).toBe('delegate')
    // A subagent's tools do not change the main scene.
    await callTool($, 'Bash', 'u9', 'a1')
    expect(await shownOn($)).toBe('delegate')
    await endTurn($, { agentId: 'a1' })
    expect(await shownOn($)).toBe('relax')
  })

  test('the band keeps what the other mods draw, with Clawd at the right end', async ($, on) => {
    engine(on)
    const ui = await $.ui.mount({ plugin: 'clawd', surface: 'desktop', component: 'AbovePrompt', props: BAND } as never)
    expect(await ui.find({ type: 'Text', text: 'ENGINE BAND' })).toBeDefined()
    const row = await ui.find({ type: 'Box' })
    const kids = ((row as unknown as { children?: { type: string; children?: { text?: string }[] }[] })?.children ?? [])
    expect(kids.map(k => k.type)).toEqual(['Box', 'Svg'])
    expect(JSON.stringify(kids[0]).includes('ENGINE BAND')).toBe(true)
    await ui.unmount()
  })

  test('Clawd is drawn once, beside the whole band, on the desktop and in VS Code', async ($, on) => {
    engine(on)
    for (const surface of ['desktop', 'vscode'] as const) {
      const ui = await $.ui.mount({ plugin: 'clawd', surface, component: 'AbovePrompt', props: BAND } as never)
      expect((await ui.findAll({ type: 'Svg' })).length).toBe(1)
      expect(await ui.find({ type: 'Text', text: 'ENGINE BAND' })).toBeDefined()
      await ui.unmount()
    }
  })

  test('the terminal, a narrow band and a survey get the band untouched', async ($, on) => {
    engine(on)
    for (const [surface, props] of [
      ['terminal', BAND],
      ['desktop', { ...BAND, bodyColumns: 60 }],
      ['desktop', { ...BAND, hasSurvey: true }],
    ] as const) {
      const ui = await $.ui.mount({ plugin: 'clawd', surface, component: 'AbovePrompt', props } as never)
      expect(await ui.find({ type: 'Svg' })).toBeUndefined()
      expect(await ui.find({ type: 'Text', text: 'ENGINE BAND' })).toBeDefined()
      await ui.unmount()
    }
  })
})

describe('an ask and its end', () => {
  test('an ask that is allowed stops the waving when the tool starts, not when it ends', async ($, on) => {
    const world = engine(on)
    await startTurn($)
    world.verdict = 'ask'
    world.answer = 'allow'
    const seen: (Scene | undefined)[] = []
    world.whileAsked = async () => {
      await world.clock.advance(WAIT_DELAY_MS + 10)
      seen.push(await shownOn($))
    }
    world.inTool = async () => {
      await world.clock.advance(HOLD_MS + 10)
      seen.push(await shownOn($))
    }
    await bash($, 'sleep 60', 'c1')
    expect(seen).toEqual(['waiting', 'terminal'])
    expect(await shownOn($)).toBe('terminal')
  })

  test('an ask that is refused ends when its call comes back as an error', async ($, on) => {
    const world = engine(on)
    await startTurn($)
    world.verdict = 'ask'
    let asked: Scene | undefined
    world.whileAsked = async () => {
      await world.clock.advance(WAIT_DELAY_MS + 10)
      asked = await shownOn($)
    }
    const out = await bash($, 'npm test', 'c1')
    expect((out as { isError?: boolean }).isError).toBe(true)
    expect(asked).toBe('waiting')
    expect(await shownOn($)).toBe('terminal')
    // The refused run is no failed test run, and nothing waits any more.
    await world.clock.advance(HOLD_MS + WAIT_DELAY_MS)
    expect(await shownOn($)).toBe('terminal')
  })

  test('a question keeps its wait through its own ask and its run', async ($, on) => {
    const world = engine(on)
    await startTurn($)
    world.verdict = 'ask'
    world.answer = 'allow'
    const seen: (Scene | undefined)[] = []
    world.whileAsked = async () => {
      seen.push(await shownOn($))
    }
    world.inTool = async () => {
      seen.push(await shownOn($))
    }
    await callTool($, 'AskUserQuestion', 'q1')
    expect(seen).toEqual(['waiting', 'waiting'])
    expect(await shownOn($)).toBe('working')
  })

  test('a new main turn starts with no ask left open', async ($, on) => {
    const world = engine(on)
    world.verdict = 'ask'
    // An ask that no call of the main loop will end.
    await $.tool.check({ tool: 'Bash', input: { command: 'ls' }, tool_use_id: 'c0' } as never)
    await startTurn($)
    await world.clock.advance(WAIT_DELAY_MS + 10)
    expect(await shownOn($)).toBe('working')
  })

  test('a subagent\'s ask ends with its call too, and the main scene comes back', async ($, on) => {
    const world = engine(on)
    await startTurn($)
    await startTurn($, 'a1')
    world.verdict = 'ask'
    world.answer = 'allow'
    const seen: (Scene | undefined)[] = []
    world.whileAsked = async () => {
      await world.clock.advance(WAIT_DELAY_MS + 10)
      seen.push(await shownOn($))
    }
    world.inTool = async () => {
      seen.push(await shownOn($))
    }
    await bash($, 'npm test', 's1', 'a1')
    expect(seen).toEqual(['waiting', 'delegate'])
    expect(await shownOn($)).toBe('delegate')
  })

  test('when the tool.call hook fails, the ask of its call still ends with the call', async ($, on) => {
    // A clock of the test's own, which can fail: the mod's `tool.call` hook then fails before `next`.
    let now = T0
    let isClockDown = false
    on('clock.now', () => {
      if (isClockDown) throw new Error('the clock is down')

      return { value: now } as never
    })
    // Timers never fire here: the test moves the time and raises an event.
    on('clock.after', () => new Promise<never>(() => {}))
    on('turn.start', (_$, e) => ({ turnId: e.turnId }))
    on('tool.call', () => ({ result: 'ok' }) as never)
    on('tool.check', () => {
      // The clock is back by the time the call is checked, so the ask is noted.
      isClockDown = false

      return { decision: 'ask' }
    })
    await startTurn($)
    isClockDown = true
    // Nobody allows the ask: the call comes back refused, past the failed hook.
    const out = await bash($, 'ls', 'c1')
    expect((out as { isError?: boolean }).isError).toBe(true)
    now += WAIT_DELAY_MS + 10
    await startTurn($, 'a1')
    expect(await shownOn($)).toBe('delegate')
  })
})

describe('the reactions', () => {
  /** The command runs long enough for the scene to change when it ends. */
  const slow = (world: World) => {
    world.inTool = () => world.clock.advance(HOLD_MS + 10)
  }

  test('a test run that passes gets a cheer for REACT_MS, one that fails a facepalm', async ($, on) => {
    const world = engine(on)
    slow(world)
    await startTurn($)
    await bash($, 'cd clawd && npm test', 'u1')
    expect(await shownOn($)).toBe('cheer')
    await world.clock.advance(REACT_MS)
    expect(await shownOn($)).toBe('terminal')
    world.result = { result: 'Exit code 1', text: 'Exit code 1', isError: true }
    await bash($, 'npm test', 'u2')
    expect(await shownOn($)).toBe('facepalm')
    await world.clock.advance(REACT_MS)
    expect(await shownOn($)).toBe('terminal')
  })

  test('a commit that lands gets its flag; a failed one, a piped run and other commands get nothing', async ($, on) => {
    const world = engine(on)
    slow(world)
    await startTurn($)
    await bash($, 'git add -A && git commit -m "scenes"', 'u1')
    expect(await shownOn($)).toBe('commit')
    await world.clock.advance(REACT_MS)
    await bash($, 'npm test 2>&1 | tail -20', 'u2')
    expect(await shownOn($)).toBe('terminal')
    await bash($, 'ls -la', 'u3')
    expect(await shownOn($)).toBe('terminal')
    world.result = { result: 'nothing to commit', text: 'nothing to commit', isError: true }
    await bash($, 'git commit -m "again"', 'u4')
    expect(await shownOn($)).toBe('terminal')
  })

  test('a command moved to the background, a refused one and a subagent\'s get no reaction', async ($, on) => {
    const world = engine(on)
    slow(world)
    await startTurn($)
    world.result = { result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1' } }
    await bash($, 'npm test', 'u1')
    expect(await shownOn($)).toBe('terminal')
    world.result = { result: 'ok' }
    world.verdict = 'ask'
    await bash($, 'npm test', 'u2')
    expect(await shownOn($)).toBe('terminal')
    world.verdict = 'allow'
    await startTurn($, 'a1')
    await bash($, 'npm test', 'u3', 'a1')
    expect(await shownOn($)).toBe('terminal')
  })

  test('a reaction waits out HOLD_MS like a tool scene, and the party still plays at once', async ($, on) => {
    const world = engine(on)
    await startTurn($)
    await bash($, 'npm test', 'u1')
    // The terminal scene is new: the cheer waits for it.
    expect(await shownOn($)).toBe('terminal')
    await world.clock.advance(HOLD_MS)
    expect(await shownOn($)).toBe('cheer')
    await endTurn($)
    expect(await shownOn($)).toBe('done')
    // A reaction never outlives its turn.
    await startTurn($)
    expect(await shownOn($)).toBe('working')
  })

  test('a waiting ask wins over a reaction', async ($, on) => {
    const world = engine(on)
    slow(world)
    await startTurn($)
    await bash($, 'npm test', 'u1')
    expect(await shownOn($)).toBe('cheer')
    let seen: Scene | undefined
    world.inTool = async () => {
      seen = await shownOn($)
    }
    await callTool($, 'AskUserQuestion', 'q1')
    expect(seen).toBe('waiting')
  })
})

describe('the end of a turn, and the long idle', () => {
  test('a turn that ends in an error or a refusal shows oops, then idle', async ($, on) => {
    const world = engine(on)
    await startTurn($)
    await endTurn($, { reason: 'error', answer: '' })
    expect(await shownOn($)).toBe('oops')
    await world.clock.advance(OOPS_MS + 10)
    expect(await shownOn($)).toBe('idle')
    await startTurn($)
    await endTurn($, { reason: 'refusal', answer: '', refusal: { category: null, explanation: null } })
    expect(await shownOn($)).toBe('oops')
    // The next turn clears the slump at once.
    await startTurn($)
    expect(await shownOn($)).toBe('working')
  })

  test('after a long idle Clawd sleeps, and any activity wakes it', async ($, on) => {
    const world = engine(on)
    await $.session.start({ cwd: '/w' } as never)
    await world.clock.advance(SLEEP_AFTER_MS - 1000)
    expect(await shownOn($)).toBe('idle')
    await world.clock.advance(1000)
    expect(await shownOn($)).toBe('sleep')
    await startTurn($)
    expect(await shownOn($)).toBe('working')
    await endTurn($)
    await world.clock.advance(DONE_MS + RELAX_MS + 10)
    expect(await shownOn($)).toBe('idle')
    await world.clock.advance(SLEEP_AFTER_MS)
    expect(await shownOn($)).toBe('sleep')
    // A subagent at work wakes it too, and its end starts the count again.
    await startTurn($, 'a1')
    expect(await shownOn($)).toBe('delegate')
    await endTurn($, { agentId: 'a1' })
    expect(await shownOn($)).toBe('idle')
    await world.clock.advance(SLEEP_AFTER_MS)
    expect(await shownOn($)).toBe('sleep')
  })
})

describe('the backpack', () => {
  test('working shows the backpack from 85% of the compaction point, and drops it after a compaction', async ($, on) => {
    const world = engine(on)
    world.usage = { tokens: 100_000, window: 200_000, threshold: 160_000 }
    await measure($, world)
    await startTurn($)
    expect(await shownOn($)).toBe('working')
    // The context grows inside the turn: the next tool call's end weighs it again.
    world.usage.tokens = 0.85 * 160_000
    await callTool($, 'TodoWrite', 'u1')
    expect(await shownOn($)).toBe('backpack')
    await callTool($, 'Read', 'u2')
    expect(await shownOn($)).toBe('read')
    await endTurn($)
    await measure($, world)
    await startTurn($)
    expect(await shownOn($)).toBe('backpack')
    await endTurn($)
    // Just compacted: no fill is known until the next response.
    world.usage = { window: 200_000, threshold: 160_000 }
    await measure($, world)
    await startTurn($)
    expect(await shownOn($)).toBe('working')
    // Token counts only, and the local breakdown: never the `full` one, which asks the API.
    expect(world.usageArgs.includes('summary')).toBe(true)
    expect(world.usageArgs.every(arg => arg === undefined || arg === 'summary')).toBe(true)
  })

  test('with auto-compact off the window is the point, and a failed reading changes nothing', async ($, on) => {
    const world = engine(on)
    world.usage = { tokens: 180_000, window: 200_000 }
    await measure($, world)
    await startTurn($)
    expect(await shownOn($)).toBe('backpack')
    await endTurn($)
    world.usage = { tokens: 100_000, window: 200_000 }
    await measure($, world)
    await startTurn($)
    expect(await shownOn($)).toBe('working')
    // No reading before the first measure: no call, no backpack.
    const calls = world.usageArgs.length
    await callTool($, 'Read', 'u1', 'a1')
    expect(world.usageArgs.length).toBe(calls)
  })
})

describe('the sounds', () => {
  /** One turn with a question in it, then the party and the rest. */
  async function turnWithAQuestion($: Engine, world: World): Promise<void> {
    await startTurn($)
    world.inTool = async () => {
      // Redraws while the scene stays must not play again.
      await shownOn($)
      await shownOn($)
    }
    await callTool($, 'AskUserQuestion', 'q1')
    await callTool($, 'AskUserQuestion', 'q2')
    world.inTool = undefined
    await endTurn($)
    await world.clock.advance(DONE_MS + RELAX_MS + 10)
  }

  test('off by default: no clip is ever played', async ($, on) => {
    const world = engine(on)
    await turnWithAQuestion($, world)
    expect(world.clips).toEqual([])
  })

  test('on: one clip as each wait begins and one as the party starts', { options: { sounds: 'on' } }, async ($, on) => {
    const world = engine(on)
    await turnWithAQuestion($, world)
    expect(world.clips).toEqual(['sounds/needs-you.wav', 'sounds/needs-you.wav', 'sounds/done.wav'])
    expect(await shownOn($)).toBe('idle')
  })

  test('on: a clip that cannot play changes nothing else', { options: { sounds: 'on' } }, async ($, on) => {
    const world = engine(on)
    world.audioFails = true
    await startTurn($)
    const ended = await endTurn($)
    expect((ended as { text: string }).text).toBe('x')
    expect(world.clips).toEqual(['sounds/done.wav'])
    expect(await shownOn($)).toBe('done')
  })
})
