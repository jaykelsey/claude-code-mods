// A command, monitor or workflow that is still running stays on screen, and Haiku is asked once how long it has left.

import type { On } from 'claude-code'
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { DONE_MS } from './activity'
import { FACE_TEXT } from './draw'
import { bandOf, callTool, endTurn, engine, labelOf, paneTexts, startSession, startTurn, written } from './testkit'
import type { World } from './testkit'

type Asked = { model: string; effort: unknown; maxTokens: unknown; timeoutMs: unknown; prompt: string; schema: unknown }

const USAGE = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
const RATIONALE = 'A weekly load of this size is usually about half an hour.'
const GUESS = `{"minutes":25,"rationale":"${RATIONALE}"}`

/** Records each completion. `reply` is the text, `fail` declines, and a function answers in its own time. */
function track(on: On, reply: string | (() => Promise<unknown>) = GUESS): Asked[] {
  const asked: Asked[] = []
  on('model.complete' as never, ((_$: unknown, e: Asked) => {
    asked.push({ model: e.model, effort: e.effort, maxTokens: e.maxTokens, timeoutMs: e.timeoutMs, prompt: String(e.prompt), schema: e.schema })
    if (typeof reply === 'function') return reply()
    if (reply === 'fail') return { value: { isAnswered: false, reason: 'api-error', status: 500, error: 'server_error', usage: USAGE } }

    return { value: { isAnswered: true, text: reply, usage: USAGE, model: 'haiku' } }
  }) as never)

  return asked
}

async function background(
  $: Engine,
  world: World,
  fields: { id?: string; description?: string; command?: string; timeout?: number; stdout?: string } = {},
): Promise<void> {
  world.result = { result: { backgroundTaskId: fields.id ?? 'bg1', stdout: fields.stdout } }
  await callTool($, 'Bash', {
    command: fields.command ?? 'python3 build.py',
    ...(fields.description === undefined ? {} : { description: fields.description }),
    ...(fields.timeout === undefined ? {} : { timeout: fields.timeout }),
  })
  world.result = { result: 'ok' }
  await world.clock.settle()
}

/** Ends the turn and waits out Done, so the row is whatever is still running. */
async function toIdle($: Engine, world: World): Promise<void> {
  await endTurn($)
  await world.clock.advance(DONE_MS)
}

describe('a pipeline that is still running', () => {
  test('a backgrounded build stays on screen after the turn goes idle, named by its description', { timeoutMs: 30_000 }, async ($, on) => {
    const world = engine($, on)
    let answer: (value: unknown) => void = () => {}
    const asked = track(on, () => new Promise(resolve => {
      answer = resolve
    }))
    await startSession($)
    await startTurn($)
    // The tool call returns while Haiku has not answered: the job is already on screen.
    const returned = background($, world, {
      description: 'Build the weekly sales pipeline',
      command: 'TOKEN=sk-PLANTED-SECRET dbt build --select weekly',
      timeout: 30 * 60_000,
      stdout: 'PLANTED-STDOUT-SECRET',
    })
    await returned
    expect(asked).toHaveLength(1)
    const during = await bandOf($)
    expect(during.label.includes('Build the weekly sales pipeline')).toBe(false)
    expect(during.texts).toContain('Build the weekly sales pipeline · estimating…')
    expect((await paneTexts($)).includes('estimating…')).toBe(true)
    expect(written(world).includes('sk-PLANTED-SECRET')).toBe(false)
    expect(written(world).includes('PLANTED-STDOUT-SECRET')).toBe(false)
    expect(written(world).includes('--select')).toBe(false)
    answer({ value: { isAnswered: true, text: GUESS, usage: USAGE, model: 'haiku' } })
    await world.clock.settle()
    const [call] = asked
    expect(call?.model).toBe('haiku')
    expect(call?.effort).toBe('low')
    expect(call?.maxTokens).toBe(200)
    expect(call?.timeoutMs).toBe(8000)
    expect(call?.schema).toMatchObject({ type: 'object', additionalProperties: false })
    expect(call?.prompt.includes('Build the weekly sales pipeline')).toBe(true)
    expect(call?.prompt.includes('dbt build --select weekly')).toBe(true)
    expect(call?.prompt.includes('sk-PLANTED-SECRET')).toBe(false)
    expect(call?.prompt.includes('PLANTED-STDOUT-SECRET')).toBe(false)
    expect((await bandOf($)).texts).toContain('Build the weekly sales pipeline · about 25m left')
    await toIdle($, world)
    const band = await bandOf($)
    expect(band.face).toBe(FACE_TEXT.running)
    expect(band.label).toBe('Build the weekly sales pipeline · about 25m left')
    expect(band.texts).toEqual([FACE_TEXT.running, 'Build the weekly sales pipeline · about 25m left'])
    // Done held the row for 8s, so the job has been running that long. The guess was 25 minutes.
    expect(await paneTexts($)).toEqual([
      'Build the weekly sales pipeline · about 25m left',
      'Build the weekly sales pipeline',
      'running 8s',
      'about 25m left',
      RATIONALE,
      'stops by 30m',
    ])

    await world.clock.advance(10 * 60_000)
    expect(await labelOf($)).toBe('Build the weekly sales pipeline · about 15m left')
    expect(await paneTexts($)).toEqual([
      'Build the weekly sales pipeline · about 15m left',
      'Build the weekly sales pipeline',
      'running 10m',
      'about 15m left',
      RATIONALE,
      'stops by 20m',
    ])
    await world.clock.advance(15 * 60_000)
    expect(await labelOf($)).toBe('Build the weekly sales pipeline · past the estimate')
    expect(asked).toHaveLength(1)
  })

  test('a workflow step replaces the update, and does not ask again', async ($, on) => {
    const world = engine($, on)
    on('agent.spawn', () => ({ model: 'haiku', agentId: 'spawned' }))
    const asked = track(on)
    await startSession($)
    await startTurn($)
    world.result = { result: { status: 'async_launched', taskId: 'wf1', workflowName: 'weekly sales', summary: 'Build the weekly sales pipeline', runId: 'run-1' } }
    await callTool($, 'Workflow', {})
    await world.clock.settle()
    expect(asked).toHaveLength(1)
    expect(asked[0]?.prompt.includes('weekly sales')).toBe(true)
    expect(asked[0]?.prompt.includes('Build the weekly sales pipeline')).toBe(true)
    await $.agent.spawn({ description: 'Load the region totals', workflow: { runId: 'run-1', agentIndex: 2 } } as never)
    await world.clock.settle()
    expect(asked).toHaveLength(1)
    await toIdle($, world)
    expect(await paneTexts($)).toContain('step 2 · Load the region totals')
    expect(await labelOf($)).toBe('weekly sales · about 25m left')
  })

  test('a failed call leaves no estimate, and no larger model is asked', async ($, on) => {
    const world = engine($, on)
    const asked = track(on, 'fail')
    await startSession($)
    await startTurn($)
    await background($, world, { description: 'Build the weekly sales pipeline' })
    await toIdle($, world)
    expect(await labelOf($)).toBe('Build the weekly sales pipeline · no estimate')
    expect(await paneTexts($)).toContain('no estimate')
    expect(asked.map(call => call.model)).toEqual(['haiku'])
  })

  test('two jobs share the row, and a busy session keeps its own sentence', async ($, on) => {
    const world = engine($, on)
    track(on)
    await startSession($)
    await startTurn($)
    await background($, world, { id: 'a', description: 'weekly sales', command: 'dbt build' })
    await background($, world, { id: 'b', description: 'nightly load', command: 'dbt build --select nightly' })
    const busy = await bandOf($)
    expect(busy.label.includes('still running')).toBe(false)
    expect(busy.texts).toContain('2 still running')
    await toIdle($, world)
    expect(await labelOf($)).toBe('2 running · weekly sales, nightly load')
    const pane = await paneTexts($)
    expect(pane).toContain('weekly sales')
    expect(pane).toContain('nightly load')
  })

  test('a helper still owns the row, with the job on the line under it', async ($, on) => {
    const world = engine($, on)
    track(on)
    await startSession($)
    await startTurn($, 'a1')
    await startTurn($)
    await background($, world, { description: 'weekly sales' })
    await toIdle($, world)
    const band = await bandOf($)
    expect(band.label).toBe('1 helper still working')
    expect(band.face).toBe(FACE_TEXT.delegating)
    expect(band.texts).toContain('weekly sales · about 25m left')
  })

  test('a foreground command and a subagent command do not appear', async ($, on) => {
    const world = engine($, on)
    const asked = track(on)
    await startSession($)
    await startTurn($)
    world.result = { result: { stdout: 'PLANTED-STDOUT-SECRET' } }
    await callTool($, 'Bash', { command: 'python3 build.py', description: 'Build the weekly sales pipeline' })
    world.result = { result: { backgroundTaskId: 'sub1' } }
    await callTool($, 'Bash', { command: 'python3 build.py', description: 'Helper build' }, 'a1')
    world.result = { result: 'ok' }
    await endTurn($, { agentId: 'a1', turnId: 't-a1' })
    await world.clock.settle()
    await toIdle($, world)
    expect(await labelOf($)).toBe('Ready when you are')
    expect(asked).toEqual([])
    expect(written(world).includes('PLANTED-STDOUT-SECRET')).toBe(false)
  })

  test('TaskStop and a finished notification take the job off the screen', async ($, on) => {
    const world = engine($, on)
    track(on)
    await startSession($)
    await startTurn($)
    await background($, world, { id: 'bg1', description: 'weekly sales' })
    const row = await $.ui.mount({
      plugin: 'companion',
      surface: 'terminal',
      component: 'UserMessage',
      props: { text: 'Loaded 3 of 12 tables\nPLANTED-STDOUT-SECRET', origin: { kind: 'task-notification' }, task: { id: 'bg1', status: 'running' }, isExpanded: false },
    } as never)
    await row.unmount()
    await world.clock.advance(1)
    expect(await paneTexts($)).toContain('Loaded 3 of 12 tables')
    expect((await paneTexts($)).includes('PLANTED-STDOUT-SECRET')).toBe(false)
    const done = await $.ui.mount({
      plugin: 'companion',
      surface: 'terminal',
      component: 'UserMessage',
      props: { text: 'Finished the load', origin: { kind: 'task-notification' }, task: { id: 'bg1', status: 'completed' }, isExpanded: false },
    } as never)
    await done.unmount()
    await world.clock.advance(1)
    await background($, world, { id: 'bg2', description: 'nightly load' })
    world.result = { result: {} }
    await callTool($, 'TaskStop', { shell_id: 'bg2' })
    await world.clock.settle()
    await toIdle($, world)
    expect(await labelOf($)).toBe('Ready when you are')
    expect(await paneTexts($)).toEqual(['Ready when you are'])
  })

  test('a reload forgets the job and does not ask again', async ($, on) => {
    const world = engine($, on)
    const asked = track(on)
    await startSession($)
    await startTurn($)
    await background($, world, { description: 'weekly sales' })
    expect(asked).toHaveLength(1)
    await startSession($)
    await world.clock.settle()
    expect(asked).toHaveLength(1)
    expect(await labelOf($)).toBe('Ready when you are')
    expect(await paneTexts($)).toEqual(['Ready when you are'])
  })

  test('the pane lists eight jobs and counts the rest', async ($, on) => {
    const world = engine($, on)
    track(on)
    await startSession($)
    await startTurn($)
    for (let i = 1; i <= 9; i++) await background($, world, { id: `j${i}`, description: `Job ${i}`, command: `echo ${i}` })
    await toIdle($, world)
    const pane = await paneTexts($)
    expect(pane).toContain('Job 1')
    expect(pane.includes('Job 9')).toBe(false)
    expect(pane).toContain('and 1 more')
  })
})

describe('the estimate option', () => {
  for (const value of ['off', 'OFF', 'true', 'yes', '']) {
    test(`set to ${JSON.stringify(value)}: nothing is asked`, { options: { estimate: value } }, async ($, on) => {
      const world = engine($, on)
      const asked = track(on)
      await startSession($)
      await startTurn($)
      await background($, world, { description: 'weekly sales' })
      await toIdle($, world)
      expect(asked).toEqual([])
      expect(await labelOf($)).toBe('weekly sales · no estimate')
      expect(await paneTexts($)).toContain('no estimate')
    })
  }
})
