import { describe, expect, test } from 'claude-code/testing'

import { parseArgs } from './model'
import { windowCommand } from './register'

// The window's own program is bin/pulse-watch.py, with its tests in bin/test_pulse_watch.py.
describe('/pulse window', () => {
  test('the command is parsed, and names the program in the mod\'s own folder', () => {
    expect(parseArgs('window')).toEqual({ kind: 'window' })
    expect(parseArgs('window now').kind).toBe('bad')
    expect(windowCommand('/home/u/.claude/plugins/session-pulse/')).toBe('python3 "/home/u/.claude/plugins/session-pulse/bin/pulse-watch.py"')
  })
})
