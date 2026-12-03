// What the README promises, held to: the calls the mod makes, what it keeps, whose work it reads,
// and how many timers it leaves running.

import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { TurnStepChunk } from 'claude-code'

import { DONE_MS, HOLD_MS, STICKY_MS, SUBJECT_CHARS, TAIL_CHARS, WAIT_DELAY_MS } from './activity'
import { SURFACES, answer, callTool, endTurn, engine, labelOf, mountPane, paneTexts, startSession, startTurn, step, thinking, toolInput, toolStart, written } from './testkit'
import type { World } from './testkit'

/** The engine calls the mod makes: the clock, its own command, its own state, opening its pane, one completion, and the session id (hashed to pick the companion's colours, kept nowhere). */
const ALLOWED = new Set(['clock.now', 'clock.after', 'command.register', 'state.get', 'state.set', 'ui.open', 'model.complete', 'session.id'])

/** Every call a mod can make on the engine, as Claude Code 2.1.334 lists them. */
const CALLS = [
  'model.complete', 'model.classify', 'model.fork', 'audio.play', 'audio.speak', 'mcp.call', 'mcp.connect',
  'session.cwd', 'session.root', 'session.model', 'session.turns', 'session.id', 'session.messages', 'session.repo',
  'session.surface', 'session.surfaces', 'session.authorize', 'session.identity', 'session.usage', 'session.version',
  'session.info', 'session.machine', 'session.redact', 'session.awake', 'session.waitUntil', 'turn.abort', 'turn.background',
  'prompt.read', 'prompt.paint', 'flag.value', 'decision.ask', 'feedback.review', 'feedback.draft', 'feedback.discard',
  'tool.list', 'tool.register', 'command.list', 'command.register', 'config.list', 'agent.list', 'agent.limits',
  'agent.register', 'agent.call', 'ui.toast', 'ui.status', 'ui.log', 'ui.notice', 'ui.invalidate', 'ui.open', 'ui.close',
  'ui.panes', 'ui.place', 'theme.set', 'theme.clear', 'ui.selection', 'ui.copy', 'ui.browse', 'ui.view', 'ui.notify',
  'ui.cancelNotify', 'ui.blit', 'fs.read', 'fs.write', 'fs.remove', 'fs.rename', 'fs.copy', 'fs.list', 'fs.exists',
  'fs.stat', 'fs.ancestors', 'store.get', 'store.set', 'store.delete', 'store.keys', 'state.get', 'state.set',
  'clock.now', 'clock.sleep', 'clock.after', 'clock.every', 'http.fetch', 'process.run', 'process.spawn', 'process.hookEnv',
  'settings.read', 'env.get', 'env.set', 'wasm.compile',
] as const

/** The calls that stream: the kit takes a generator for them. */
const STREAMS: ReadonlySet<string> = new Set(['process.spawn'])

/** Events a mod could raise to send something on: a prompt, an agent, a message, a telemetry record. */
const SENDS = ['prompt.submit', 'prompt.fill', 'agent.spawn', 'telemetry.log', 'session.send', 'session.append'] as const

const SECRETS = {
  thinking: 'THOUGHT-ABOUT-PAYROLL',
  helperThinking: 'HELPER-THOUGHT-ABOUT-PAYROLL',
  content: 'password = "hunter2-CONTENT"',
  command: 'TOKEN=sk-COMMAND-ARG',
  query: 'select ssn from PAYROLL_QUERY_TEXT',
  result: 'RESULT-ROW-123-45-6789',
  answer: 'ANSWER-TEXT-TO-THE-PERSON',
  url: 'q=SEARCHED-FOR-THIS',
  helperFile: 'helper-only-file.py',
  prompt: 'PROMPT-FOR-THE-HELPER',
}

/** One session that does everything the mod watches, with a secret in every place it reads. */
async function busySession($: Engine, world: World): Promise<void> {
  await startSession($)
  await startTurn($)
  await step($, world, [
    thinking(`${SECRETS.thinking} `),
    () => world.clock.advance(HOLD_MS),
    thinking('and more of it.'),
    toolStart('Write'),
    toolInput(`{"file_path": "/work/load.py", "content": "import snowflake.connector\\n${SECRETS.content.replace(/"/g, '\\"')}`),
    () => world.clock.advance(HOLD_MS),
  ])
  await callTool($, 'Write', { file_path: '/work/load.py', content: `import snowflake.connector\n${SECRETS.content}\n` })
  await world.clock.advance(HOLD_MS)
  world.result = { result: SECRETS.result }
  await callTool($, 'Bash', { command: `${SECRETS.command} python3 load.py --password hunter2-CONTENT` })
  await world.clock.advance(HOLD_MS)
  await callTool($, 'Bash', { command: `snowsql -q "${SECRETS.query}"` })
  await world.clock.advance(HOLD_MS)
  await callTool($, 'mcp__snowflake__run_query', { sql: SECRETS.query })
  await callTool($, 'mcp__bigquery__execute_sql', { query: SECRETS.query })
  await callTool($, 'Read', { file_path: '/work/data/payroll.csv' })
  await callTool($, 'Grep', { pattern: SECRETS.query })
  await callTool($, 'WebFetch', { url: `https://example.com/search?${SECRETS.url}`, prompt: SECRETS.prompt })
  await callTool($, 'WebSearch', { query: SECRETS.url })
  await world.clock.advance(HOLD_MS + STICKY_MS)
  // A helper, with thinking and work of its own.
  await callTool($, 'Agent', { description: 'Check the totals', prompt: SECRETS.prompt })
  await startTurn($, 'a1')
  await step($, world, [thinking(SECRETS.helperThinking), toolStart('Write'), toolInput(`{"file_path": "/work/${SECRETS.helperFile}"}`)], 'a1')
  await callTool($, 'Write', { file_path: `/work/${SECRETS.helperFile}`, content: SECRETS.content }, 'a1')
  await endTurn($, { agentId: 'a1', turnId: 't-a1' })
  // An ask, answered after a while.
  world.verdict = 'ask'
  world.answer = 'allow'
  world.whileAsked = () => world.clock.advance(WAIT_DELAY_MS + 500)
  await $.tool.check({ tool: 'Bash', input: { command: `git push ${SECRETS.command}` }, tool_use_id: 'ask-1' } as never)
  await $.tool.call({ tool: 'Bash', tool_use_id: 'ask-1', command: `git push ${SECRETS.command}` } as never)
  world.verdict = 'allow'
  world.whileAsked = undefined
  await world.clock.advance(HOLD_MS + STICKY_MS)
  await step($, world, [thinking(`Looking at the rows. ${SECRETS.thinking}`), () => world.clock.advance(HOLD_MS), answer(SECRETS.answer)])
  // Every surface's row and pane, the pane's button, and the command in each of its forms.
  for (const surface of SURFACES) {
    await labelOf($)
    const ui = await mountPane($, surface)
    if (await ui.find({ type: 'Button', key: 'thoughts' })) {
      await ui.press({ key: 'thoughts' })
      await ui.press({ key: 'thoughts' })
    }
    await ui.unmount()
    const band = await $.ui.mount({ plugin: 'companion', surface, component: 'AbovePrompt', props: { hasSurvey: false, isWorking: true, maxRows: 6, bodyColumns: 90, scroll: { offset: 0, bodyRows: 5 }, view: {} } } as never)
    await band.press({ key: 'companion' })
    await band.unmount()
  }
  for (const args of ['', 'hide', 'show', 'nonsense']) await $.command.run({ command: 'companion', args, origin: { kind: 'composer' } } as never)
  await endTurn($, { answer: SECRETS.answer })
  await world.clock.advance(DONE_MS + 1000)
  await startTurn($)
  await endTurn($, { reason: 'error' })
  await world.clock.advance(60_000)
  await $.session.end({ sessionId: 's1', reason: 'exit' } as never)
  await world.clock.settle()
}

describe('what leaves the session', () => {
  for (const thoughts of ['show', 'hide'] as const) {
    test(`thoughts ${thoughts}: the mod calls the clock, its command, its state and its pane, and nothing else`, { options: { thoughts }, timeoutMs: 30_000 }, async ($, on) => {
      const made: string[] = []
      const world = engine($, on)
      // The world answers the calls the mod may make. Every other call a mod can make is caught here.
      for (const op of CALLS) {
        if (ALLOWED.has(op)) continue
        if (STREAMS.has(op)) {
          on(op as never, async function* () {
            made.push(op)

            return { value: undefined }
          } as never)
          continue
        }
        on(op as never, (() => {
          made.push(op)

          return { value: undefined }
        }) as never)
      }
      for (const event of SENDS) {
        on(event as never, ((_$: unknown, e: unknown) => {
          made.push(event)

          return e
        }) as never)
      }
      const estimates: string[] = []
      on('model.complete' as never, ((_$: unknown, e: { model?: string }) => {
        estimates.push(e.model ?? '')

        return { value: { isAnswered: false, reason: 'empty-reply', usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } }
      }) as never)
      await busySession($, world)
      expect(made).toEqual([])
      // A session with no background job asks nothing.
      expect(estimates).toEqual([])
      // And the session did happen: the mod saw it and showed it.
      const labels = world.writes.filter(write => write.key === 'now').map(write => (write.value as { value: { label: string } }).value.label)
      expect(labels.includes('Writing Python for Snowflake: load.py')).toBe(true)
      expect(labels.includes('Running SQL on Snowflake: snowsql')).toBe(true)
      expect(labels.some(label => label.startsWith('Waiting for your OK'))).toBe(true)
      expect(labels.at(-1)).toBe('Ready when you are')
    })
  }

  test('the allowlist is the list of calls the hooks make, no longer', () => {
    // `plugin validate` prints the same list from the code; this keeps the test's copy honest.
    expect([...ALLOWED].every(op => (CALLS as readonly string[]).includes(op))).toBe(true)
    expect(ALLOWED.size).toBe(8)
  })
})

describe('what is kept', () => {
  test('five values in the session state: the activity, the thinking, the seconds, the hide switch, and the jobs', { timeoutMs: 30_000 }, async ($, on) => {
    const world = engine($, on)
    await busySession($, world)
    expect([...new Set(world.writes.map(write => write.key))].sort()).toEqual(['beat', 'isHushed', 'jobs', 'now', 'thought'])
    for (const write of world.writes) {
      if (write.key === 'now') {
        const { shape, value } = write.value as { shape: string; value: Record<string, unknown> }
        expect(shape).toBe('now-1')
        expect(Object.keys(value).sort()).toEqual(['activity', 'badges', 'isThinking', 'label', 'since'])
        // A sentence about the work, never the work: a kind, and at most one short name.
        expect(String(value['label']).length <= 60 + SUBJECT_CHARS).toBe(true)
      } else if (write.key === 'thought') {
        expect(typeof write.value).toBe('string')
        expect(String(write.value).length <= TAIL_CHARS).toBe(true)
      } else if (write.key === 'beat') {
        expect(Number.isInteger(write.value)).toBe(true)
      } else if (write.key === 'jobs') {
        const { shape, value } = write.value as { shape: string; value: unknown }
        expect(shape).toBe('jobs-1')
        expect(Array.isArray(value)).toBe(true)
      } else {
        expect(typeof write.value).toBe('boolean')
      }
    }
  })

  test('no file body, command line, query, result, answer, prompt or search goes into the state', { timeoutMs: 30_000 }, async ($, on) => {
    const world = engine($, on)
    await busySession($, world)
    const kept = written(world)
    for (const secret of [SECRETS.content, 'hunter2', SECRETS.command, 'sk-COMMAND', SECRETS.query, 'PAYROLL_QUERY', SECRETS.result, SECRETS.answer, SECRETS.url, SECRETS.prompt]) {
      expect(kept.includes(secret), secret).toBe(false)
    }
    // The thinking is the one thing it shows as written, and only while the turn runs.
    expect(kept.includes(SECRETS.thinking)).toBe(true)
    expect(world.writes.filter(write => write.key === 'thought').at(-1)?.value).toBe('')
  })

  test('the thinking leaves the state when the turn ends, when it is interrupted, and when the session ends', async ($, on) => {
    const world = engine($, on)
    const last = (): unknown => world.writes.filter(write => write.key === 'thought').at(-1)?.value
    await startSession($)
    await startTurn($)
    await step($, world, [thinking('one')])
    expect(last()).toBe('one')
    await endTurn($)
    expect(last()).toBe('')
    await startTurn($)
    await step($, world, [thinking('two')])
    expect(last()).toBe('two')
    await endTurn($, { isAborted: true, reason: 'aborted' })
    expect(last()).toBe('')
    await startTurn($)
    await step($, world, [thinking('three')])
    expect(last()).toBe('three')
    await $.session.end({ sessionId: 's1', reason: 'exit' } as never)
    expect(last()).toBe('')
  })

  test('a reload mid-turn starts from nothing: the thinking an earlier load left is cleared', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    await step($, world, [thinking('left behind')])
    await startSession($)
    expect(world.writes.filter(write => write.key === 'thought').at(-1)?.value).toBe('')
    expect(await paneTexts($)).toEqual(['Ready when you are'])
  })
})

describe('thoughts hidden', () => {
  for (const value of ['hide', 'shwo', 'hid', 'off', 'true', '']) {
    test(`the option set to ${JSON.stringify(value)}: the thinking never reaches the state or the screen`, { options: { thoughts: value }, timeoutMs: 30_000 }, async ($, on) => {
      const world = engine($, on)
      await startSession($)
      await startTurn($)
      await step($, world, [thinking(SECRETS.thinking), () => world.clock.advance(2100), thinking(' and more')])
      expect(written(world).includes('THOUGHT')).toBe(false)
      expect(world.writes.filter(write => write.key === 'thought').every(write => write.value === '')).toBe(true)
      for (const surface of SURFACES) {
        const ui = await mountPane($, surface)
        expect((await ui.findAll({ type: 'Text' })).map(node => node.text)).toEqual([
          'Thinking · 2s',
          '(thoughts hidden)',
          'Thinking',
          'Thoughts are hidden by this mod\'s "thoughts" option.',
        ])
        // No button turns them on: only the option does.
        expect(await ui.find({ type: 'Button', key: 'thoughts' })).toBeUndefined()
        await ui.unmount()
      }
      const out = (await $.command.run({ command: 'companion', args: 'show', origin: { kind: 'composer' } } as never)) as { text: string }
      expect(out.text.startsWith('The thinking is hidden by the mod\'s "thoughts" option.')).toBe(true)
      await step($, world, [thinking(SECRETS.thinking)])
      expect(written(world).includes('THOUGHT')).toBe(false)
      // It still says what the session does.
      await world.clock.advance(HOLD_MS)
      await callTool($, 'Write', { file_path: '/work/a.py', content: '' })
      expect(await labelOf($)).toBe('Writing Python: a.py')
    })
  }

  test('hidden for the session by the button: a reload keeps it hidden', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await $.command.run({ command: 'companion', args: 'hide', origin: { kind: 'composer' } } as never)
    // The mod's memory is gone after a reload; the switch is in the state.
    await startSession($)
    await startTurn($)
    const before = world.writes.length
    await step($, world, [thinking(SECRETS.thinking)])
    expect(written({ ...world, writes: world.writes.slice(before) }).includes('THOUGHT')).toBe(false)
    expect((await paneTexts($))[1]).toBe('(thoughts hidden)')
  })
})

describe('subagents', () => {
  test("a helper's stream passes through unread and unchanged", async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    await step($, world, [thinking('Mine.')])
    await startTurn($, 'a1')
    const before = world.writes.length
    const sent: TurnStepChunk[] = [
      thinking(SECRETS.helperThinking),
      toolStart('Write'),
      toolInput(`{"file_path": "/work/${SECRETS.helperFile}", "content": "import snowflake.connector"}`),
      answer(SECRETS.answer),
    ]
    const got = await step($, world, sent, 'a1')
    expect(got).toEqual(sent)
    // Nothing was written for it: not its thinking, not its file, not a change of activity.
    expect(world.writes.slice(before)).toEqual([])
    expect(await paneTexts($)).toEqual(['Thinking', 'Mine.', 'Thinking'])
  })

  test("a helper's tool calls never show as the session's own", async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    await callTool($, 'Read', { file_path: '/work/mine.py' })
    await world.clock.advance(HOLD_MS)
    await startTurn($, 'a1')
    await callTool($, 'Write', { file_path: `/work/${SECRETS.helperFile}`, content: 'import snowflake.connector\n' }, 'a1')
    await callTool($, 'Bash', { command: `python3 ${SECRETS.helperFile}` }, 'a1')
    await world.clock.advance(HOLD_MS + STICKY_MS)
    expect(written(world).includes('helper-only')).toBe(false)
    expect(written(world).includes('Snowflake')).toBe(false)
    // The helper is counted, and that is all.
    expect(await labelOf($)).toBe('Reading mine.py')
    // What a helper wrote is not remembered as the session's script either.
    await callTool($, 'Bash', { command: `python3 ${SECRETS.helperFile}` })
    expect(written(world).includes('Snowflake')).toBe(false)
  })

  test("the main session's stream passes through unchanged too", async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    const sent: TurnStepChunk[] = [thinking('a'), thinking(''), toolStart('Bash'), toolInput('{"command": "ls"}'), answer('b')]
    expect(await step($, world, sent)).toEqual(sent)
  })

  test('helpers at work are counted while the session waits on them, and after it ends its turn', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    await startTurn($, 'a1')
    await startTurn($, 'a2')
    await world.clock.advance(HOLD_MS)
    expect(await labelOf($)).toBe('Delegating to 2 helpers')
    await endTurn($, { agentId: 'a1', turnId: 't-a1' })
    await world.clock.advance(HOLD_MS)
    expect(await labelOf($)).toBe('Delegating to 1 helper')
    await endTurn($)
    await world.clock.advance(DONE_MS + 100)
    expect(await labelOf($)).toBe('1 helper still working')
    await endTurn($, { agentId: 'a2', turnId: 't-a2' })
    expect(await labelOf($)).toBe('Ready when you are')
  })
})

describe('one timer', () => {
  test('however much happens, at most one timer is left to fire', { timeoutMs: 30_000 }, async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    await step($, world, [thinking('a'), thinking('b'), toolStart('Bash'), toolInput('{"command": "ls"}'), thinking('c')])
    await callTool($, 'Read', { file_path: '/a' })
    await callTool($, 'Bash', { command: 'ls' })
    await $.tool.check({ tool: 'Bash', input: { command: 'rm -rf x' }, tool_use_id: 'ask-9' } as never)
    world.verdict = 'ask'
    await $.tool.check({ tool: 'Bash', input: { command: 'rm -rf x' }, tool_use_id: 'ask-9' } as never)
    await step($, world, [thinking('d'), answer('e')])
    // Many were set along the way; all but the last were cancelled, and a cancelled one runs nothing.
    expect(world.clock.waiting() > 1).toBe(true)
    expect(await world.clock.fireAll()).toBe(1)
  })

  test('a second session start cancels the timer of the first', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    await step($, world, [])
    // The seconds counter has a timer running.
    expect(world.clock.waiting() >= 1).toBe(true)
    await startSession($)
    expect(await world.clock.fireAll()).toBe(0)
    expect(await labelOf($)).toBe('Ready when you are')
  })

  test('the session end cancels it: nothing fires into a session that is over', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    await step($, world, [])
    await endTurn($)
    // Done shows for a while: a timer waits to clear it.
    expect(world.clock.waiting() >= 1).toBe(true)
    await $.session.end({ sessionId: 's1', reason: 'exit' } as never)
    const before = world.writes.length
    expect(await world.clock.fireAll()).toBe(0)
    expect(world.writes.length).toBe(before)
  })

  test('an idle session sets no timer at all', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await world.clock.advance(600_000)
    expect(world.clock.waiting()).toBe(0)
  })
})

describe('the thoughts option', () => {
  for (const value of ['show', ' Show ', 'SHOW']) {
    test(`set to ${JSON.stringify(value)}: the thinking shows`, { options: { thoughts: value } }, async ($, on) => {
      const world = engine($, on)
      await startSession($)
      await startTurn($)
      await step($, world, [thinking('A plan.')])
      expect(await paneTexts($)).toEqual(['Thinking', 'A plan.', 'Thinking'])
    })
  }
})
