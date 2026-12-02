import { describe, expect, test } from 'claude-code/testing'

import { DONE_MS, HOLD_MS, OOPS_MS, STICKY_MS, WAIT_DELAY_MS } from './activity'
import { FACE_TEXT, bandLabel, headSvg } from './draw'
import { PANE } from './register'
import {
  BAND,
  SURFACES,
  answer,
  bandOf,
  callTool,
  endTurn,
  engine,
  labelOf,
  startSession,
  startTurn,
  step,
  thinking,
  toolInput,
  toolStart,
  watchBand,
} from './testkit'

/** For a test that looks at the screen between two chunks of a stream: the kit waits for the mod to go quiet before each look. */
const SLOW_MS = 20_000

describe('the row above the prompt', () => {
  for (const surface of SURFACES) {
    test(`on ${surface}: the engine's band, then a face, one sentence and the button`, async ($, on) => {
      const world = engine($, on)
      await startSession($, { surface })
      const ui = await $.ui.mount({ plugin: 'companion', surface, component: 'AbovePrompt', props: BAND } as never)
      const texts = (await ui.findAll({ type: 'Text' })).map(node => node.text)
      // What the engine and the mods before this one put in the band stays.
      expect(texts.includes('ENGINE BAND')).toBe(true)
      const mine = texts.filter(text => text !== 'ENGINE BAND')
      if (surface === 'terminal') {
        expect(mine).toEqual([FACE_TEXT.idle, 'Ready when you are'])
        expect(await ui.find({ type: 'Svg' })).toBeUndefined()
      } else {
        // The face is the character's own head: a small still image, with the text face as its description.
        expect(mine).toEqual(['Ready when you are'])
        const face = await ui.find({ type: 'Svg' })
        expect(face?.props.source).toBe(headSvg('idle'))
        expect(face?.props.alt).toBe(FACE_TEXT.idle)
        expect(face?.props.isInteractive).toBeUndefined()
      }
      expect((await ui.find({ type: 'Box', key: 'companion-band' }))?.props.flexDirection).toBe('row')
      const button = await ui.find({ type: 'Button', key: 'companion' })
      expect(button?.props.label).toBe('Companion')
      world.opened.length = 0
      await ui.press({ key: 'companion' })
      await world.clock.settle()
      expect(world.opened).toEqual([PANE])
      await ui.unmount()
    })
  }

  test('a survey in the band has the row to itself', async ($, on) => {
    engine($, on)
    await startSession($)
    expect((await bandOf($, 'terminal', { ...BAND, hasSurvey: true })).texts).toEqual([])
  })

  test('a long sentence is cut to the row, never wrapped', () => {
    expect(bandLabel('Thinking', 80)).toBe('Thinking')
    const cut = bandLabel('Writing Python for Snowflake: a_very_long_file_name_that_goes_on.py', 50)
    expect(cut.length).toBe(28)
    expect(cut.endsWith('…')).toBe(true)
    expect(bandLabel('Running a command: git status', 0).length).toBe(12)
  })

  test('every activity has a face five columns wide, in plain ASCII', () => {
    for (const face of Object.values(FACE_TEXT)) expect(/^[\x20-\x7e]{5}$/.test(face)).toBe(true)
  })
})

describe('what the session is doing', () => {
  test('a turn from start to end: getting started, thinking, a tool, the answer, done, idle', { timeoutMs: SLOW_MS }, async ($, on) => {
    const world = engine($, on)
    await startSession($)
    expect(await labelOf($)).toBe('Ready when you are')
    await startTurn($)
    expect(await labelOf($)).toBe('Getting started')
    const band = await watchBand($)
    await step($, world, [thinking('The user wants the totals.'), async () => expect(await band.label()).toBe('Thinking')])
    await world.clock.advance(HOLD_MS)
    await callTool($, 'Read', { file_path: '/work/data/sales.csv' })
    expect(await band.label()).toBe('Reading sales.csv')
    await world.clock.advance(HOLD_MS + STICKY_MS)
    await step($, world, [
      answer('The totals '),
      // The step began as thinking a moment ago: the row holds that for HOLD_MS.
      async () => expect(await band.label()).toBe('Thinking'),
      () => world.clock.advance(HOLD_MS),
      async () => expect(await band.label()).toBe('Writing the answer'),
    ])
    await band.close()
    await endTurn($)
    expect(await bandOf($)).toEqual({ face: FACE_TEXT.done, label: 'Done', texts: [FACE_TEXT.done, 'Done'] })
    await world.clock.advance(DONE_MS + 100)
    expect(await labelOf($)).toBe('Ready when you are')
  })

  test('writing Python shows while the file is still being written', { timeoutMs: SLOW_MS }, async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    const band = await watchBand($)
    await step($, world, [
      thinking('I will write a script.'),
      toolStart('Write'),
      toolInput('{"file_pa'),
      // Nothing says what the call is about yet.
      async () => expect(await band.label()).toBe('Thinking'),
      () => world.clock.advance(HOLD_MS),
      toolInput('th": "/work/load.py", "content": "import pandas'),
      async () => expect(await band.label()).toBe('Writing Python: load.py'),
      () => world.clock.advance(HOLD_MS),
      toolInput(' as pd\\nimport snowflake.connector\\n'),
      async () => expect(await band.label()).toBe('Writing Python for Snowflake: load.py'),
    ])
    await band.close()
    await callTool($, 'Write', { file_path: '/work/load.py', content: 'import snowflake.connector\n' })
    expect(await labelOf($)).toBe('Writing Python for Snowflake: load.py')
  })

  test('a script the session wrote for a warehouse is a query when it runs', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    await callTool($, 'Write', { file_path: '/work/report.py', content: 'from google.cloud import bigquery\n' })
    await world.clock.advance(HOLD_MS)
    await callTool($, 'Bash', { command: 'python3 report.py --month 11' })
    expect(await labelOf($)).toBe('Querying BigQuery with Python: report.py')
    expect((await bandOf($)).face).toBe(FACE_TEXT.querying)
  })

  test('thinking after a query came back is analyzing the results', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    await callTool($, 'Bash', { command: 'snowsql -q "select region, sum(amount) from sales group by 1"' })
    expect(await labelOf($)).toBe('Running SQL on Snowflake: snowsql')
    await world.clock.advance(HOLD_MS + STICKY_MS)
    await step($, world, [thinking('West leads.'), async () => expect(await labelOf($)).toBe('Analyzing the results')])
  })

  test('three read-only calls in a row are analyzing', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    await callTool($, 'Read', { file_path: '/work/a.py' })
    await world.clock.advance(HOLD_MS)
    await callTool($, 'Grep', { pattern: 'total' })
    await world.clock.advance(HOLD_MS)
    world.inTool = async () => expect(await labelOf($)).toBe('Analyzing: reading b.py')
    await callTool($, 'Read', { file_path: '/work/b.py' })
    world.inTool = undefined
    await world.clock.advance(HOLD_MS)
    // Writing breaks the streak.
    await callTool($, 'Edit', { file_path: '/work/b.py', old_string: 'a', new_string: 'b' })
    expect(await labelOf($)).toBe('Editing Python: b.py')
  })

  test('quick changes inside a turn hold for HOLD_MS; the newest then shows', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    await world.clock.advance(HOLD_MS)
    await callTool($, 'Read', { file_path: '/work/a.py' })
    await world.clock.advance(300)
    await callTool($, 'Bash', { command: 'git status' })
    expect(await labelOf($)).toBe('Reading a.py')
    await world.clock.advance(HOLD_MS)
    expect(await labelOf($)).toBe('Running a command: git status')
  })

  test('an ask shows waiting once it has stood for WAIT_DELAY_MS, and ends when it is answered', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    world.verdict = 'ask'
    world.answer = 'allow'
    world.whileAsked = async () => {
      await world.clock.advance(WAIT_DELAY_MS - 100)
      expect((await labelOf($)).startsWith('Waiting')).toBe(false)
      await world.clock.advance(200)
      expect(await bandOf($)).toEqual({
        face: FACE_TEXT.waiting,
        label: 'Waiting for your OK (running a command: git push)',
        texts: [FACE_TEXT.waiting, 'Waiting for your OK (running a command: git push)'],
      })
    }
    world.inTool = async () => expect(await labelOf($)).toBe('Running a command: git push')
    const id = 'ask-1'
    const verdict = await $.tool.check({ tool: 'Bash', input: { command: 'git push' }, tool_use_id: id } as never)
    expect(verdict.decision).toBe('ask')
    await $.tool.call({ tool: 'Bash', tool_use_id: id, command: 'git push' } as never)
    expect((await labelOf($)).startsWith('Waiting')).toBe(false)
  })

  test('a question to the person waits from the start', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    world.inTool = async () => expect(await labelOf($)).toBe('Waiting on you: it has a question')
    await callTool($, 'AskUserQuestion', { questions: [] })
  })

  test('a turn that fails says so, then goes idle', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    await endTurn($, { reason: 'error' })
    expect(await bandOf($)).toEqual({ face: FACE_TEXT.oops, label: 'Something went wrong', texts: [FACE_TEXT.oops, 'Something went wrong'] })
    await world.clock.advance(OOPS_MS + 100)
    expect(await labelOf($)).toBe('Ready when you are')
  })

  test('an interrupted turn goes straight to idle', async ($, on) => {
    engine($, on)
    await startSession($)
    await startTurn($)
    await endTurn($, { isAborted: true, reason: 'aborted' })
    expect(await labelOf($)).toBe('Ready when you are')
  })

  test('a tool that throws still ends its call', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await startTurn($)
    world.inTool = async () => {
      throw new Error('boom')
    }
    await callTool($, 'Bash', { command: 'git status' }).catch(() => {})
    world.inTool = undefined
    await world.clock.advance(HOLD_MS + STICKY_MS)
    await step($, world, [thinking('Hm.'), async () => expect(await labelOf($)).toBe('Thinking')])
  })
})

describe('the /companion command and the pane at the start', () => {
  test('the session registers /companion and opens the pane', async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await world.clock.settle()
    expect(world.commands).toEqual(['companion'])
    expect(world.opened).toEqual([PANE])
  })

  test('openAtStart off: the pane waits for the command or the button', { options: { openAtStart: 'off' } }, async ($, on) => {
    const world = engine($, on)
    await startSession($)
    await world.clock.settle()
    expect(world.opened).toEqual([])
    const out = await $.command.run({ command: 'companion', args: '', origin: { kind: 'composer' } } as never)
    expect(out).toEqual({ text: 'Companion opened.' })
    expect(world.opened).toEqual([PANE])
  })

  test('a session nobody watches opens no pane', async ($, on) => {
    const world = engine($, on)
    await startSession($, { isInteractive: false })
    await world.clock.settle()
    expect(world.opened).toEqual([])
  })

  test('no room for the pane: the command says so', async ($, on) => {
    const world = engine($, on)
    world.hasRoom = false
    await startSession($)
    const out = (await $.command.run({ command: 'companion', args: '', origin: { kind: 'composer' } } as never)) as { text: string }
    expect(out.text.includes('waiting for room')).toBe(true)
  })

  test('an argument it does not know gets the usage', async ($, on) => {
    engine($, on)
    await startSession($)
    const out = (await $.command.run({ command: 'companion', args: 'dance', origin: { kind: 'composer' } } as never)) as { text: string }
    expect(out.text.startsWith('Usage: /companion')).toBe(true)
  })
})
