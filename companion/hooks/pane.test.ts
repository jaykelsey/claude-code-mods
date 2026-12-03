import { describe, expect, test } from 'claude-code/testing'

import { HOLD_MS, STICKY_MS } from './activity'
import { ART, headSvg, sceneAlt, sceneCells, sceneSvg } from './draw'
import { DEFAULT_LOOK, lookOf } from './look'
import { FLUSH_MS } from './register'
import { PANE_PROPS, SURFACES, callTool, endTurn, engine, mountPane, paneTexts, startSession, startTurn, step, thinking, toolInput, toolStart, written } from './testkit'

const IDLE_SCENE = { activity: 'idle', badges: [], isThinking: false, label: 'Ready when you are' } as const

describe('the pane', () => {
  for (const surface of SURFACES) {
    test(`on ${surface}: the character, the sentence and the thoughts button`, async ($, on) => {
      engine($, on)
      await startSession($, { surface })
      const ui = await mountPane($, surface)
      if (surface === 'terminal') {
        const picture = await ui.find({ type: 'Raster', key: 'scene' })
        expect(picture?.props.columns).toBe(ART.width)
        expect(picture?.props.rows).toBe(ART.height / 2)
        expect(await ui.find({ type: 'Svg' })).toBeUndefined()
      } else {
        const picture = await ui.find({ type: 'Svg' })
        expect(picture?.props.source).toBe(sceneSvg(IDLE_SCENE))
        expect(picture?.props.alt).toBe(sceneAlt(IDLE_SCENE))
        // An image, not an interactive frame: a frame reloads at every change.
        expect(picture?.props.isInteractive).toBeUndefined()
        expect(await ui.find({ type: 'Raster' })).toBeUndefined()
      }
      expect((await ui.findAll({ type: 'Text' })).map(node => node.text)).toEqual(['Ready when you are'])
      expect((await ui.find({ type: 'Button', key: 'thoughts' }))?.props.label).toBe('Hide thoughts')
      // Between thoughts there is no bubble.
      expect(await ui.find({ type: 'Box', key: 'bubble' })).toBeUndefined()
      await ui.unmount()
    })
  }

  test('thinking fills the bubble; the tool that follows keeps it as the last thought, with its badges named', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    await step($, world, [thinking('The loader needs the Snowflake connector. '), thinking('I will write it in Python.')])
    expect(await paneTexts($)).toEqual(['Thinking', 'The loader needs the Snowflake connector. I will write', 'it in Python.', 'Thinking'])
    await world.clock.advance(HOLD_MS)
    await callTool($, 'Write', { file_path: '/work/load.py', content: 'import snowflake.connector\n' })
    expect(await paneTexts($)).toEqual([
      'Last thought',
      'The loader needs the Snowflake connector. I will write',
      'it in Python.',
      'Writing Python for Snowflake: load.py',
      'On screen: Python · Snowflake',
    ])
    const ui = await mountPane($)
    expect((await ui.find({ type: 'Svg' }))?.props.source).toBe(sceneSvg({ activity: 'writing', badges: ['python', 'snowflake'], isThinking: false }))
    expect((await ui.find({ type: 'Svg' }))?.props.alt).toBe('The companion at its desk. Writing Python for Snowflake: load.py. On its screen: Python and Snowflake.')
    await ui.unmount()
    await endTurn($)
    // The turn is over: its thinking is gone from the pane and from the state.
    expect(await paneTexts($)).toEqual(['Done'])
    expect(world.writes.filter(write => write.key === 'thought').at(-1)?.value).toBe('')
  })

  test('a new step starts a new bubble', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    await step($, world, [thinking('First I look at the file.')])
    await world.clock.advance(HOLD_MS)
    await callTool($, 'Read', { file_path: '/work/a.py' })
    await world.clock.advance(HOLD_MS + STICKY_MS)
    await step($, world, [thinking('Now the fix.')])
    expect(await paneTexts($)).toEqual(['Thinking', 'Now the fix.', 'Thinking'])
  })

  test('with no thinking text the bubble counts the seconds', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    await step($, world, [])
    expect(await paneTexts($)).toEqual(['Thinking', '…', 'Thinking'])
    await world.clock.advance(3200)
    expect(await paneTexts($)).toEqual(['Thinking · 3s', '…', 'Thinking'])
    // The seconds are the only thing written while it waits: one write a second.
    expect(world.writes.filter(write => write.key === 'beat').map(write => write.value)).toEqual([0, 1, 2, 3])
  })

  test('the thinking is written at most every FLUSH_MS, however fast it streams', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    const words = Array.from({ length: 40 }, (_, i) => thinking(`word${i} `))
    // Forty chunks, 25 ms apart: one second of thinking.
    await step($, world, words.flatMap(chunk => [chunk, () => world.clock.advance(25)]))
    const flushes = world.writes.filter(write => write.key === 'thought' && write.value !== '')
    expect(flushes.length >= 2 && flushes.length <= 1000 / FLUSH_MS + 2).toBe(true)
    // The last write holds all of it.
    expect(String(flushes.at(-1)?.value).endsWith('word39 ')).toBe(true)
  })

  test('Hide thoughts empties the bubble and the state; Show thoughts brings the thinking back', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    await step($, world, [thinking('The totals look off by one row.')])
    const ui = await mountPane($)
    await ui.press({ key: 'thoughts' })
    await world.clock.settle()
    expect((await ui.findAll({ type: 'Text' })).map(node => node.text)).toEqual(['Thinking', '(thoughts hidden)', 'Thinking'])
    expect((await ui.find({ type: 'Button', key: 'thoughts' }))?.props.label).toBe('Show thoughts')
    expect(world.writes.filter(write => write.key === 'thought').at(-1)?.value).toBe('')
    // More thinking while hidden stays out of the state.
    const before = world.writes.length
    await step($, world, [thinking('Still off by one.')])
    expect(written({ ...world, writes: world.writes.slice(before) }).includes('Still off')).toBe(false)
    await ui.press({ key: 'thoughts' })
    await world.clock.settle()
    expect((await ui.findAll({ type: 'Text' })).map(node => node.text)).toEqual(['Thinking', 'Still off by one.', 'Thinking'])
    await ui.unmount()
  })

  test('/companion hide and show do the same from the prompt', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    await step($, world, [thinking('A plan.')])
    const run = (args: string) => $.command.run({ command: 'companion', args, origin: { kind: 'composer' } } as never)
    expect(await run('hide')).toEqual({ text: 'The thought bubble now only says that Claude is thinking.' })
    expect(await paneTexts($)).toEqual(['Thinking', '(thoughts hidden)', 'Thinking'])
    expect(await run('show')).toEqual({ text: 'The thought bubble shows the thinking again.' })
    expect(await paneTexts($)).toEqual(['Thinking', 'A plan.', 'Thinking'])
  })

  test('a narrow pane stacks the bubble under the picture', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    await step($, world, [thinking('Short.')])
    const wide = await mountPane($, 'terminal')
    expect((await wide.find({ type: 'Box', key: 'stage' }))?.props.flexDirection).toBe('row')
    await wide.unmount()
    const narrow = await mountPane($, 'terminal', { ...PANE_PROPS, bodyColumns: 44 })
    expect((await narrow.find({ type: 'Box', key: 'stage' }))?.props.flexDirection).toBe('column')
    expect((await narrow.find({ type: 'Box', key: 'bubble' }))?.props.borderStyle).toBe('round')
    await narrow.unmount()
  })

  test('the sentence wraps in the pane, so a long one is whole in a narrow pane', async ($, on) => {
    engine($, on)
    await startSession($)
    const ui = await mountPane($, 'terminal', { ...PANE_PROPS, bodyColumns: 44 })
    const texts = await ui.findAll({ type: 'Text' })
    expect(texts.find(node => node.text === IDLE_SCENE.label)?.props.wrap).toBe('wrap')
    await ui.unmount()
  })

  test('the picture changes with the scene, not with each line of thinking', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    const ui = await mountPane($)
    const sources: unknown[] = []
    const look = async (): Promise<void> => {
      sources.push((await ui.find({ type: 'Svg' }))?.props.source)
    }
    await step($, world, [thinking('one '), look, () => world.clock.advance(FLUSH_MS), thinking('two '), look, () => world.clock.advance(FLUSH_MS), thinking('three'), look])
    expect(new Set(sources).size).toBe(1)
    expect(sources[0]).toBe(sceneSvg({ activity: 'thinking', badges: [], isThinking: true }))
    await ui.unmount()
  })

  test('a call being written shows on the monitor before it runs', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    await world.clock.advance(HOLD_MS)
    const ui = await mountPane($, 'desktop')
    await step($, world, [
      toolStart('Bash'),
      toolInput('{"command": "bq query --use_legacy_sql=false \'select region from sales\'"}'),
      // The step opened as thinking a moment ago: the picture holds that for HOLD_MS.
      () => world.clock.advance(HOLD_MS),
      async () => expect((await ui.find({ type: 'Svg' }))?.props.source).toBe(sceneSvg({ activity: 'querying', badges: ['sql', 'bigquery'], isThinking: false })),
    ])
    await ui.unmount()
  })

  test("the companion wears its session's look, in the pane and in the row, and the default with no id", async ($, on) => {
    engine($, on)
    // An id whose look is not the default, so the test tells the two apart.
    const id = ['session-a', 'session-b', 'session-c', 'session-d'].find(one => lookOf(one).key !== DEFAULT_LOOK.key) ?? ''
    expect(id).not.toBe('')
    on('session.id', () => ({ value: id }))
    await startSession($, { surface: 'desktop' })
    const pane = await mountPane($, 'desktop')
    expect((await pane.find({ type: 'Svg' }))?.props.source).toBe(sceneSvg(IDLE_SCENE, lookOf(id)))
    expect((await pane.find({ type: 'Svg' }))?.props.source).not.toBe(sceneSvg(IDLE_SCENE))
    await pane.unmount()
    const band = await $.ui.mount({ plugin: 'companion', surface: 'desktop', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 6, bodyColumns: 80, scroll: { offset: 0, bodyRows: 5 }, view: {} } } as never)
    expect((await band.find({ type: 'Svg' }))?.props.source).toBe(headSvg('idle', lookOf(id)))
    await band.unmount()
    const terminal = await mountPane($, 'terminal')
    expect((await terminal.find({ type: 'Raster', key: 'scene' }))?.props.cells).toBe(sceneCells(IDLE_SCENE, lookOf(id)).cells)
  })
})
