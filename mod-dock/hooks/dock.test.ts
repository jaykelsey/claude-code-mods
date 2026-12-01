import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine, MockClock, Plugin } from 'claude-code/testing'
import type { CommandInfo, On, PaneOpenArgs } from 'claude-code'

import {
  RESCAN_MS,
  actionNote,
  buildRows,
  chipLabel,
  claudeDirOf,
  compareVersions,
  hiddenNames,
  homeOf,
  isSafeName,
  joinPath,
  loadedFrom,
  mergeCopies,
  namedFolder,
  notSeenNote,
  hasModules,
  installedPlaces,
  optionLabel,
  parseInstalled,
  parseManifest,
  parseMarkets,
  planOf,
  pluginsDirOf,
  statusWord,
  summaryOf,
  uiOf,
  unloadedNote,
} from './dock'
import type { Found } from './dock'
import type { DiskMod } from '../types'

const SURFACES = ['terminal', 'desktop'] as const

const BAND = {
  hasSurvey: false,
  isCollapsed: false,
  isWorking: false,
  maxRows: 6,
  bodyColumns: 100,
  scroll: { offset: 0, bodyRows: 5 },
  view: {},
} as const

const PANE = {
  title: 'Mod dock',
  isFocused: false,
  bodyColumns: 100,
  placement: 'dock',
  scroll: { offset: 0, bodyRows: 20 },
  view: {},
} as const

/** The person named the mods folder: the scan lists it, and reads the plugin registry beside it, wherever the home folder is. */
const OPTIONS = { options: { modsDir: '/mods' } }

/** One row of the engine's own plugin list. */
type Listed = { name: string; scope: string; state: 'enabled' | 'disabled' | 'failed' }

// ---------------------------------------------------------------------------
// The stand-in engine

/** What the test sets up and reads back around the stand-in engine. */
type World = {
  clock: MockClock
  /** Every pane the dock asked to open. */
  opened: PaneOpenArgs[]
  /** Every pane id the dock asked to close. */
  closed: string[]
  /** Every toast text. */
  toasts: string[]
  /** Every path the dock wrote. */
  writes: string[]
  /** Every path the dock read. */
  reads: string[]
  /** Every folder the dock listed. */
  lists: string[]
  /** File path → text. A folder exists while a file lies under it. */
  files: Record<string, string>
  /** Folders that exist with nothing in them. */
  roots: string[]
  /** Paths whose read fails. */
  unreadable: string[]
  /** What `$.command.list()` answers. */
  commands: CommandInfo[]
  /** The commands the dock registered. */
  registered: string[]
  /** True while every `fs.list` fails. */
  isListFailing: boolean
  /** What `$.env.get` answers by name; a name not here is unset. */
  env: Record<string, string>
  /** The engine's own plugin list (`engine.plugins` in `$.state`), or undefined where the host serves none. */
  plugins: Listed[] | undefined
  /** How many times the band was drawn: the dock's hook asks the engine beneath for its band each time. */
  bandDraws: number
}

const manifest = (name: string, version: string, description = `${name} does a job.`): string =>
  JSON.stringify({ name, version, description })

const command = (name: string, plugin: string): CommandInfo => ({ name, description: `${name} command`, source: 'plugin', plugin })

/**
 * Two session folders: agent-radar twice, a placeholder that is hidden by default, a mod nobody loaded (`notes`, with the
 * files a real mod has, among them ones a copy leaves out) and one that holds a single manifest.
 */
function fixture(mods = '/mods'): Pick<World, 'files' | 'roots'> {
  const path = (session: string, mod: string): string => `${mods}/${session}/${mod}/.claude-plugin/plugin.json`
  const notes = (rest: string): string => `${mods}/s2/notes/${rest}`

  return {
    roots: [mods],
    files: {
      [`${mods}/.DS_Store`]: '',
      [path('s1', 'agent-radar')]: manifest('agent-radar', '0.3.0', 'Skills band and a subagent pane.'),
      [path('s1', 'usage-meter')]: manifest('usage-meter', '0.1.0', 'Tokens and cost.'),
      [path('s2', 'agent-radar')]: manifest('agent-radar', '0.2.0'),
      [path('s2', 'conversation-atlas-plus')]: manifest('conversation-atlas-plus', '0.1.0', 'Tracks the conversation.'),
      [path('s2', 'hot-reload-on')]: manifest('hot-reload-on', '0.1.0'),
      [path('s2', 'notes')]: manifest('notes', '0.4.2', 'Keeps notes.'),
      [notes('.claude-plugin/types/claude-code/index.d.ts')]: 'engine types',
      [notes('hooks/hooks.json')]: '{ "modules": ["./register.tsx"] }',
      [notes('hooks/register.tsx')]: 'export const register = () => {}',
      [notes('hooks/ding.wav')]: 'RIFF',
      [notes('node_modules/x/index.js')]: 'module.exports = 1',
      [notes('types/index.d.ts')]: 'export type Note = string',
      [notes('tsconfig.json')]: '{}',
    },
  }
}

/** What stands for the engine beneath the plugin. */
function engine(on: On, setup: Partial<World> = {}): World {
  const world: World = {
    clock: mock.clock(on),
    opened: [],
    closed: [],
    toasts: [],
    writes: [],
    reads: [],
    lists: [],
    unreadable: [],
    ...fixture(),
    commands: [command('radar', 'agent-radar'), command('meter', 'usage-meter')],
    registered: [],
    isListFailing: false,
    env: {},
    plugins: undefined,
    bandDraws: 0,
    ...setup,
  }
  mock.env(on, world.env)
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  // A Windows path is written with backslashes all through, any other with slashes.
  const under = (dir: string): string => `${dir}${dir.includes('\\') ? '\\' : '/'}`
  // Off Windows the engine takes a path that starts with a drive letter for one under the working directory and puts that
  // folder in front of it: the stand-in takes the lead off again, so the test sees the path the dock asked for.
  const asked = (path: string): string => path.replace(/^\/.*?(?=[A-Za-z]:\\)/, '')
  on('fs.list', (_$, e) => {
    const dir = asked(e.path ?? '')
    world.lists.push(dir)
    if (world.isListFailing) throw new Error('EACCES')
    const prefix = under(dir)
    const seen = new Map<string, 'dir' | 'file'>()
    for (const path of Object.keys(world.files)) {
      if (!path.startsWith(prefix)) continue
      const parts = path.slice(prefix.length).split(prefix.slice(-1))
      seen.set(parts[0] ?? '', parts.length > 1 ? 'dir' : 'file')
    }
    if (seen.size === 0 && !world.roots.includes(dir)) throw new Error('ENOENT')

    return { value: [...seen].map(([name, kind]) => ({ name, kind, size: 0, mtimeMs: 0, isLink: false })) }
  })
  on('fs.exists', (_$, e) => {
    const at = asked(e.path)

    return { value: world.roots.includes(at) || Object.keys(world.files).some(path => path === at || path.startsWith(under(at))) }
  })
  on('state.get', { plugin: 'engine', key: 'plugins' }, () => ({
    value: { value: world.plugins, version: world.plugins === undefined ? 0 : 1 },
  }))
  on('fs.read', (_$, e) => {
    const path = asked(e.path)
    world.reads.push(path)
    const text = world.files[path]
    if (text === undefined || world.unreadable.includes(path)) throw new Error('ENOENT')

    return { value: text }
  })
  on('fs.write', (_$, e) => {
    world.writes.push(e.path)
    world.files[e.path] = e.text

    return { value: undefined }
  })
  on('command.list', () => ({ value: world.commands }))
  on('command.register', (_$, e) => {
    world.registered.push(e.name)

    return { value: { command: e.name } }
  })
  on('ui.open', (_$, e) => {
    world.opened.push(e)

    return { value: { isPlaced: true } }
  })
  on('ui.close', (_$, e) => {
    world.closed.push(e.id)

    return { value: undefined }
  })
  on('ui.toast', (_$, e) => {
    world.toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    world.bandDraws += 1
    const { Text } = $.ui.resolve(e)

    return h(Text, null, 'ENGINE BAND') as never
  })
  on('ui.render', { component: 'SessionMode' }, ($, e) => {
    const { Text } = $.ui.resolve(e)

    return h(Text, null, 'ENGINE MODES') as never
  })

  return world
}

const FOOTER = { modes: [] } as const

/** What the person types: `/dock refresh` is `typed('dock', 'refresh')`. */
const typed = (name: string, args = '') =>
  ({
    command: name,
    args,
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  }) as never

const dockArgs = (args: string) => typed('dock', args)

/** Another mod, as the engine sees it: it opens and closes its own pane and registers a command late, each on a command of its own. */
const NEIGHBOUR: Plugin = {
  name: 'agent-radar',
  register: on => {
    on('command.run', { command: 'radar' }, async $ => {
      await $.ui.open({ id: 'agents', title: 'Subagents' })

      return { text: 'opened' }
    })
    on('command.run', { command: 'radar-close' }, async $ => {
      await $.ui.close({ id: 'agents' })

      return { text: 'closed' }
    })
    on('command.run', { command: 'radar-late' }, async ($, e) => {
      await $.command.register({ name: e.args, description: 'A command that arrives late' })

      return { text: 'registered' }
    })
  },
}

const WITH_NEIGHBOUR = { ...OPTIONS, plugins: [NEIGHBOUR] }

/**
 * A mod with a band of its own, the way agent-radar and usage-meter have one. The band is one row to a plugin: this hook
 * answers its own row and no other, so the dock's row stays, even with this mod outside the dock.
 */
const BAND_NEIGHBOUR: Plugin = {
  name: 'band-neighbour',
  tier: 'prepend',
  register: on => {
    on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
      const { Text } = $.ui.resolve(e)

      return h(Text, null, 'NEIGHBOUR BAND') as never
    })
  },
}

const WITH_BAND_NEIGHBOUR = { ...OPTIONS, plugins: [BAND_NEIGHBOUR] }

/**
 * A mod that holds the whole band above the prompt: it sits outside the dock, draws its own row and arranges the band
 * (`AbovePromptList`) to pass on that row alone, so the dock's row is never drawn while it has something to show.
 */
const BAND_HOG: Plugin = {
  name: 'band-hog',
  tier: 'prepend',
  register: on => {
    on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
      const { Text } = $.ui.resolve(e)

      return h(Text, null, 'HOG BAND') as never
    })
    on('ui.render', { component: 'AbovePromptList' }, (_$, e, next) =>
      next({ ...e, props: { ...e.props, rows: e.props.rows.filter(row => row.plugin === 'band-hog') } }),
    )
  },
}

const WITH_HOG = { ...OPTIONS, plugins: [BAND_HOG] }

/** Starts the dock as a session does, then lets its two timers run. */
async function start($: Engine, world: World): Promise<void> {
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await world.clock.advance(2000)
}

// ---------------------------------------------------------------------------
// Pure logic

const disk = (fields: Partial<DiskMod> & Pick<DiskMod, 'name'>): DiskMod => ({
  version: '1.0.0',
  description: '',
  path: `/mods/s1/${fields.name}`,
  copies: 1,
  inSession: false,
  ...fields,
})

const found = (fields: Partial<Found> & Pick<Found, 'name' | 'path'>): Found => ({
  version: '1.0.0',
  description: '',
  isSession: false,
  ...fields,
})

describe('reading mods', () => {
  test('a manifest keeps its name, version and a clipped description', () => {
    expect(parseManifest('{"name":"a","version":"1.2.3","description":"does   a\\n job"}')).toEqual({
      name: 'a',
      version: '1.2.3',
      description: 'does a job',
    })
    expect(parseManifest('{"name":"a"}')).toEqual({ name: 'a', version: '', description: '' })
    expect(parseManifest(JSON.stringify({ name: 'a', description: 'x'.repeat(500) }))?.description).toHaveLength(240)
  })

  test('text that is no manifest is left out', () => {
    expect(parseManifest('not json')).toBeUndefined()
    expect(parseManifest('[]')).toBeUndefined()
    expect(parseManifest('{"version":"1"}')).toBeUndefined()
    expect(parseManifest('{"name":""}')).toBeUndefined()
  })

  test('the scan is planned from where the dock sits, or from the folder the person names', () => {
    expect(planOf('/home/u/.claude/dev-mods/abc/mod-dock', '')).toEqual({
      devMods: '/home/u/.claude/dev-mods',
      plugins: '/home/u/.claude/plugins',
      sessionId: 'abc',
      flat: '',
      isNamed: false,
    })
    expect(planOf('/home/u/claude/mods/mod-dock', '')).toEqual({
      devMods: '/home/u/.claude/dev-mods',
      plugins: '/home/u/.claude/plugins',
      sessionId: '',
      flat: '/home/u/claude/mods',
      isNamed: false,
    })
    expect(planOf('/opt/mods/mod-dock', '')).toEqual({ devMods: '', plugins: '', sessionId: '', flat: '/opt/mods', isNamed: false })
    expect(planOf('/home/u/.claude/dev-mods/abc/mod-dock', '/x/dev/')).toEqual({
      devMods: '/x/dev',
      plugins: '/x/plugins',
      sessionId: 'abc',
      flat: '',
      isNamed: true,
    })
  })

  test('a dock installed from a marketplace sits in the plugin cache: the folders come from the home folder, and its neighbours are not scanned', () => {
    const root = '/Users/pat/.claude/plugins/cache/claude-code-mods/mod-dock/0.5.0'
    const plan = { devMods: '/Users/pat/.claude/dev-mods', plugins: '/Users/pat/.claude/plugins', sessionId: '', flat: '', isNamed: false }
    expect(planOf(root, '', { home: '/Users/pat' })).toEqual(plan)
    // with nothing from the environment, the dock's own path still shows where Claude Code's folder is
    expect(planOf(root, '', {})).toEqual(plan)
    expect(planOf('/root/.claude/plugins/cache/m/mod-dock/0.5.0', '')).toMatchObject({ devMods: '/root/.claude/dev-mods', plugins: '/root/.claude/plugins' })
  })

  test('the home folder can be anywhere, and CLAUDE_CONFIG_DIR stands in for its .claude folder', () => {
    expect(planOf('/srv/mods/mod-dock', '', { home: '/root' })).toEqual({
      devMods: '/root/.claude/dev-mods',
      plugins: '/root/.claude/plugins',
      sessionId: '',
      flat: '/srv/mods',
      isNamed: false,
    })
    expect(planOf('/srv/mods/mod-dock', '', { home: '/var/lib/ci/' })).toMatchObject({ plugins: '/var/lib/ci/.claude/plugins' })
    expect(planOf('/srv/mods/mod-dock', '', { home: '/' })).toMatchObject({ plugins: '/.claude/plugins' })
    expect(planOf('/srv/mods/mod-dock', '', { home: '/root', configDir: '/data/claude/' })).toMatchObject({
      devMods: '/data/claude/dev-mods',
      plugins: '/data/claude/plugins',
    })
    expect(claudeDirOf('/srv/mods/mod-dock', { home: '  ', configDir: '' })).toBe('')
    // the environment is asked first, so a dock run from one home's session folder lists the home the session has
    expect(planOf('/home/u/.claude/dev-mods/abc/mod-dock', '', { home: '/home/u' })).toMatchObject({ sessionId: 'abc', flat: '' })
    expect(planOf('/home/u/.claude/dev-mods/abc/mod-dock', '', { home: '/home/other' })).toEqual({
      devMods: '/home/other/.claude/dev-mods',
      plugins: '/home/other/.claude/plugins',
      sessionId: '',
      flat: '/home/u/.claude/dev-mods/abc',
      isNamed: false,
    })
  })

  test('a Windows path keeps its backslashes, and its home is USERPROFILE', () => {
    const cache = 'C:\\Users\\pat\\.claude\\plugins\\cache\\claude-code-mods\\mod-dock\\0.5.0'
    const plan = {
      devMods: 'C:\\Users\\pat\\.claude\\dev-mods',
      plugins: 'C:\\Users\\pat\\.claude\\plugins',
      sessionId: '',
      flat: '',
      isNamed: false,
    }
    expect(planOf(cache, '', { profile: 'C:\\Users\\pat' })).toEqual(plan)
    expect(planOf(cache, '', {})).toEqual(plan)
    // a shell on Windows may point HOME at a folder of its own: Claude Code goes by USERPROFILE there
    expect(homeOf(cache, { home: 'C:\\cygwin64\\home\\pat', profile: 'C:\\Users\\pat' })).toBe('C:\\Users\\pat')
    expect(homeOf('/home/pat/mods/mod-dock', { home: '/home/pat', profile: 'C:\\Users\\pat' })).toBe('/home/pat')
    expect(homeOf(cache, { home: 'C:\\Users\\pat' })).toBe('C:\\Users\\pat')
    expect(planOf('C:\\Users\\pat\\.claude\\dev-mods\\abc\\mod-dock', '', { profile: 'c:\\users\\pat\\' })).toMatchObject({ sessionId: 'abc', flat: '' })
    expect(planOf('D:\\work\\mods\\mod-dock', '', { profile: 'C:\\Users\\pat' })).toMatchObject({ flat: 'D:\\work\\mods' })
    expect(planOf('D:\\work\\mods\\mod-dock', 'D:\\work\\dev-mods\\')).toMatchObject({ devMods: 'D:\\work\\dev-mods', plugins: 'D:\\work\\plugins' })
    expect(joinPath('C:\\Users\\pat', '.claude', 'plugins')).toBe('C:\\Users\\pat\\.claude\\plugins')
    expect(joinPath('C:/Users/pat/', 'x')).toBe('C:/Users/pat/x')
    expect(joinPath('/mods', 's1', 'notes')).toBe('/mods/s1/notes')
  })

  test('the old default of the mods folder option, hot-reload-on, names no folder', () => {
    expect(namedFolder('hot-reload-on')).toBe('')
    expect(namedFolder(' hot-reload-on ')).toBe('')
    expect(namedFolder('')).toBe('')
    expect(namedFolder(' /x/dev/ ')).toBe('/x/dev')
    expect(planOf('/srv/mods/mod-dock', 'hot-reload-on', { home: '/root' })).toMatchObject({ devMods: '/root/.claude/dev-mods', isNamed: false })
  })

  test('versions compare number by number', () => {
    expect(compareVersions('0.10.0', '0.9.0')).toBeGreaterThan(0)
    expect(compareVersions('1.0', '1.0.0')).toBe(0)
    expect(compareVersions('', '0.0.1')).toBeLessThan(0)
  })

  test('copies of one mod merge to one entry: this session first, then the highest version', () => {
    const merged = mergeCopies([
      found({ name: 'a', path: '/m/s1/a', version: '0.2.0' }),
      found({ name: 'a', path: '/m/s2/a', version: '0.10.0' }),
      found({ name: 'b', path: '/m/s1/b', version: '1.0.0' }),
      found({ name: 'b', path: '/m/s9/b', version: '0.5.0', isSession: true }),
    ])
    expect(merged.map(one => [one.name, one.path, one.version, one.copies, one.inSession])).toEqual([
      ['a', '/m/s2/a', '0.10.0', 2, false],
      ['b', '/m/s9/b', '0.5.0', 2, true],
    ])
  })

  test('only plugins that own a command count as loaded, and a tail after @ is dropped', () => {
    const list = [
      command('radar', 'agent-radar@inline'),
      command('radar-mode', 'agent-radar'),
      { name: 'clear', description: '', source: 'builtin' as const },
      command('meter', 'usage-meter'),
    ]
    expect(loadedFrom(list)).toEqual([
      { name: 'agent-radar', command: 'radar' },
      { name: 'usage-meter', command: 'meter' },
    ])
  })

  test('the hidden option is a trimmed comma list', () => {
    expect(hiddenNames(' a, b ,,c ')).toEqual(['a', 'b', 'c'])
    expect(hiddenNames('')).toEqual([])
    expect(hiddenNames(undefined)).toEqual([])
  })
})

describe('rows and words', () => {
  const rowsOf = (extra: Partial<Parameters<typeof buildRows>[0]> = {}) =>
    buildRows({
      disk: [
        disk({ name: 'agent-radar', version: '0.3.0' }),
        disk({ name: 'usage-meter' }),
        disk({ name: 'notes' }),
        disk({ name: 'lost', inSession: true }),
        disk({ name: 'hot-reload-on' }),
      ],
      loaded: [
        { name: 'agent-radar', command: 'radar' },
        { name: 'usage-meter', command: 'meter' },
      ],
      panes: [],
      hidden: ['hot-reload-on'],
      selfRoot: '/self',
      ...extra,
    })

  test('loaded, not seen and on disk only are told apart, in that order, and the dock lists itself', () => {
    const rows = rowsOf()
    expect(rows.map(row => `${row.glyph} ${row.name}`)).toEqual([
      '● agent-radar',
      '● mod-dock',
      '● usage-meter',
      '! lost',
      '○ notes',
    ])
    const self = rows.find(row => row.isSelf)
    expect(self?.path).toBe('/self')
    expect(self?.command).toBe('dock')
    expect(self?.window).toEqual({ pane: 'dock', title: 'Mod dock' })
  })

  test('a status carries its reason in plain words', () => {
    const rows = rowsOf()
    expect(rows.find(row => row.name === 'agent-radar')?.reason).toContain('seen through /radar')
    expect(rows.find(row => row.name === 'notes')?.reason).toContain('Only in a dev-mods folder')
    expect(rows.find(row => row.name === 'lost')?.reason).toContain('failed to load')
  })

  test('a hidden mod is left out, but never the dock', () => {
    expect(rowsOf().some(row => row.name === 'hot-reload-on')).toBe(false)
    expect(rowsOf({ hidden: ['hot-reload-on', 'mod-dock', 'notes'] }).map(row => row.name)).toEqual(['agent-radar', 'mod-dock', 'usage-meter', 'lost'])
  })

  test('a known mod that is loaded but not on disk still shows; an unknown plugin does not', () => {
    const rows = rowsOf({
      disk: [],
      loaded: [
        { name: 'agent-radar', command: 'radar' },
        { name: 'mattpocock-skills', command: 'tdd' },
      ],
    })
    expect(rows.map(row => row.name)).toEqual(['agent-radar', 'mod-dock'])
    expect(rows[0]?.path).toBe('')
  })

  test('a window counts as open when its pane id was seen open', () => {
    const rows = rowsOf({ panes: ['agents', 'dock'] })
    expect(rows.find(row => row.name === 'agent-radar')?.isOpen).toBe(true)
    expect(rows.find(row => row.name === 'mod-dock')?.isOpen).toBe(true)
    expect(rows.find(row => row.name === 'usage-meter')?.isOpen).toBe(false)
  })

  test('the summary counts the mods, the active ones and the rest', () => {
    const rows = rowsOf()
    expect(summaryOf(rows, true)).toBe('5 mods · 3 active · 2 not loaded')
    expect(summaryOf(rows, false)).toBe('3/5 active')
    expect(summaryOf(rows.slice(0, 1), true)).toBe('1 mod · 1 active')
  })

  test('chips and options say the status and whether the window is open', () => {
    const closed = rowsOf().find(row => row.name === 'agent-radar')
    const open = rowsOf({ panes: ['agents'] }).find(row => row.name === 'agent-radar')
    const idle = rowsOf().find(row => row.name === 'notes')
    expect(closed && chipLabel(closed)).toBe('● agent-radar')
    expect(open && chipLabel(open)).toBe('● agent-radar · open')
    expect(open && optionLabel(open)).toBe('● agent-radar (open, pick to close)')
    expect(closed && actionNote(closed)).toBe('pick to open')
    expect(idle && optionLabel(idle)).toBe('○ notes (not loaded here)')
  })

})

describe('installed mods', () => {
  const registry = JSON.stringify({
    version: 2,
    plugins: {
      'agent-radar@claude-code-mods': [{ scope: 'user', installPath: '/cache/agent-radar/0.4.0', version: '0.4.0' }],
      'no-path@claude-code-mods': [{ scope: 'user' }],
      'a/b@claude-code-mods': [{ installPath: '/x' }],
      broken: [{ installPath: '/y' }],
    },
  })

  test('the registry lists each installed plugin with the folder it keeps', () => {
    expect(parseInstalled(registry)).toEqual([{ name: 'agent-radar', market: 'claude-code-mods', installPath: '/cache/agent-radar/0.4.0' }])
    expect(parseInstalled(undefined)).toEqual([])
    expect(parseInstalled('not json')).toEqual([])
    expect(parseInstalled('{"plugins":[]}')).toEqual([])
  })

  test('a marketplace that is a folder is read in place, the others from their install copy', () => {
    const markets = parseMarkets(
      JSON.stringify({
        'claude-code-mods': { source: { source: 'directory', path: '/m' }, installLocation: '/m' },
        official: { source: { source: 'git', url: 'x' }, installLocation: '/o' },
      }),
    )
    expect([...markets]).toEqual([['claude-code-mods', '/m']])
    const radar = { name: 'agent-radar', market: 'claude-code-mods', installPath: '/cache/r' }
    expect(installedPlaces(radar, markets)).toEqual(['/m/agent-radar', '/cache/r'])
    expect(installedPlaces({ ...radar, market: 'official' }, markets)).toEqual(['/cache/r'])
    expect(parseMarkets(undefined).size).toBe(0)
  })

  test('only a plugin whose hooks.json names a module is a mod', () => {
    expect(hasModules('{ "modules": ["./register.tsx"] }')).toBe(true)
    expect(hasModules('{"modules":[]}')).toBe(false)
    expect(hasModules('{"hooks":{}}')).toBe(false)
    expect(hasModules(undefined)).toBe(false)
  })

  test('the plugins folder sits next to the mods folder', () => {
    expect(pluginsDirOf('/home/u/.claude/dev-mods')).toBe('/home/u/.claude/plugins')
    expect(pluginsDirOf('/mods')).toBe('/plugins')
    expect(pluginsDirOf('')).toBe('')
  })

  test('the installed copy is shown over a newer dev copy, but this session’s own copy wins', () => {
    const dev = found({ name: 'a', path: '/m/s1/a', version: '0.3.0' })
    const installed = found({ name: 'a', path: '/market/a', version: '0.2.1', isInstalled: true })
    expect(mergeCopies([dev, installed])[0]).toMatchObject({ path: '/market/a', version: '0.2.1', isInstalled: true, copies: 2 })
    const own = found({ name: 'a', path: '/m/s9/a', version: '0.1.0', isSession: true })
    expect(mergeCopies([dev, installed, own])[0]).toMatchObject({ path: '/m/s9/a', version: '0.1.0', inSession: true, copies: 3 })
    expect(mergeCopies([dev, installed, own])[0]?.isInstalled).toBeUndefined()
  })

  test('one folder found as a mods-folder entry and as an installed plugin is one copy', () => {
    const merged = mergeCopies([found({ name: 'a', path: '/market/a' }), found({ name: 'a', path: '/market/a', isInstalled: true })])
    expect(merged).toHaveLength(1)
    expect(merged[0]).toMatchObject({ copies: 1, isInstalled: true })
  })

})

describe('a mod that is not loaded', () => {
  const rowsOf = (disk: DiskMod[]) =>
    buildRows({ disk, loaded: [], panes: [], hidden: [], selfRoot: '/self' })
  const only = disk({ name: 'orphan', path: '/home/u/.claude/dev-mods/s1/orphan' })
  const market = disk({ name: 'fresh', path: '/home/u/claude/mods/fresh', isMarket: true, market: 'my-mods' })
  const installed = disk({ name: 'notes', path: '/home/u/claude/mods/notes', isMarket: true, isInstalled: true, market: 'my-mods' })

  test('a mod in a marketplace folder that is not installed is told the /plugin install line for that marketplace', () => {
    const row = rowsOf([market]).find(one => one.name === 'fresh')
    expect(row?.isMarket).toBe(true)
    expect(row?.reason).toBe('In the my-mods marketplace but not installed. /plugin install fresh@my-mods installs it.')
    expect(row && actionNote(row)).toBe('not installed')
    expect(row && unloadedNote(row)).toBe('fresh is not installed. Run /plugin install fresh@my-mods.')
  })

  test('a marketplace mod whose marketplace name was not kept is still told where to install it', () => {
    const row = rowsOf([disk({ name: 'fresh', path: '/home/u/claude/mods/fresh', isMarket: true })]).find(one => one.name === 'fresh')
    expect(row?.reason).toBe('In a marketplace folder but not installed. /plugin installs it from there.')
    expect(row && unloadedNote(row)).toBe('fresh is not installed. /plugin installs it from its marketplace.')
  })

  test('a mod found only beside the dock is said to be not installed, with the one way to load it from a folder', () => {
    const row = rowsOf([disk({ name: 'side', path: '/work/mods/side', isBeside: true })]).find(one => one.name === 'side')
    expect(row?.isBeside).toBe(true)
    expect(row?.reason).toBe(
      'In the folder the dock is in, but not installed, so this session does not load it. Starting Claude Code with --plugin-dir and its folder loads it for one session.',
    )
    expect(row && actionNote(row)).toBe('not installed')
    expect(row && unloadedNote(row)).toBe(
      'side is not installed: it is only in /work/mods/side. To load it for one session, start Claude Code with --plugin-dir and that folder.',
    )
    // installed or in a marketplace, the folder beside the dock is spoken of as that
    expect(rowsOf([disk({ name: 'side', isBeside: true, isInstalled: true })]).find(one => one.name === 'side')?.isBeside).toBe(false)
    expect(rowsOf([disk({ name: 'side', isBeside: true, isMarket: true, market: 'm' })]).find(one => one.name === 'side')?.isBeside).toBe(false)
  })

  test('no advice names a script the person does not have', () => {
    for (const row of rowsOf([only, market, installed, disk({ name: 'side', isBeside: true }), disk({ name: 'lost', inSession: true })])) {
      expect(`${row.reason} ${unloadedNote(row)} ${actionNote(row)}`).not.toMatch(/sync\.sh|your mods folder/)
    }
  })

  test('an installed mod is told to reload, even when its folder is also a marketplace folder', () => {
    const row = rowsOf([installed]).find(one => one.name === 'notes')
    expect(row?.isMarket).toBe(false)
    expect(row?.isInstalled).toBe(true)
    expect(row && actionNote(row)).toBe('installed, not loaded here')
    expect(row && unloadedNote(row)).toBe('notes is installed but not loaded in this session. Run /reload-plugins.')
  })

  test('a mod only in a dev-mods folder is said to be not installed, and nothing offers to load it', () => {
    const row = rowsOf([only]).find(one => one.name === 'orphan')
    expect(row && actionNote(row)).toBe('not loaded here')
    expect(row && unloadedNote(row)).toBe(
      'orphan is not installed: it is only in /home/u/.claude/dev-mods/s1/orphan. To load it for one session, start Claude Code with --plugin-dir and that folder.',
    )
    expect(row?.reason).toBe(
      'Only in a dev-mods folder, where Claude Code keeps a mod written in a session, and not loaded in this session. Starting Claude Code with --plugin-dir and its folder loads it for one session.',
    )
  })

  test('a note says why a mod loaded in this session\u2019s folder was not seen', () => {
    const lost = buildRows({ disk: [disk({ name: 'lost', inSession: true })], loaded: [], panes: [], hidden: [], selfRoot: '/self' })
    expect(lost.find(one => one.name === 'lost') && notSeenNote(lost.find(one => one.name === 'lost') as never)).toContain('was not seen loaded')
  })

  test('a marketplace copy is shown over a newer dev copy, and the flags of one folder found twice are joined', () => {
    const dev = found({ name: 'a', path: '/m/s1/a', version: '0.9.0' })
    const market = found({ name: 'a', path: '/market/a', version: '0.2.0', isMarket: true, market: 'my-mods' })
    expect(mergeCopies([dev, market])[0]).toMatchObject({ path: '/market/a', isMarket: true, market: 'my-mods', copies: 2 })
    const both = mergeCopies([market, found({ name: 'a', path: '/market/a', version: '0.2.0', isInstalled: true })])
    expect(both).toHaveLength(1)
    expect(both[0]).toMatchObject({ copies: 1, isInstalled: true, isMarket: true, market: 'my-mods' })
  })

  test('the dock\u2019s own folder that is also a marketplace folder is one copy, known by its marketplace', () => {
    const beside = found({ name: 'a', path: '/market/a', isBeside: true })
    const market = found({ name: 'a', path: '/market/a', isMarket: true, market: 'my-mods' })
    const merged = mergeCopies([beside, market])
    expect(merged).toEqual([expect.objectContaining({ copies: 1, isMarket: true, market: 'my-mods', isBeside: true })])
    expect(rowsOf(merged).find(one => one.name === 'a')).toMatchObject({ isMarket: true, isBeside: false, market: 'my-mods' })
    // found beside the dock and nowhere else, it carries no marketplace
    expect(mergeCopies([beside])[0]).toEqual({ name: 'a', version: '1.0.0', description: '', path: '/market/a', copies: 1, inSession: false, isBeside: true })
  })

  test('only plain names join into a path', () => {
    expect(isSafeName('notes')).toBe(true)
    expect(isSafeName('conversation-atlas-plus')).toBe(true)
    expect(isSafeName('..')).toBe(false)
    expect(isSafeName('a/b')).toBe(false)
    expect(isSafeName('')).toBe(false)
  })
})

describe('what the engine says is loaded', () => {
  const rowsOf = (plugins: { name: string; scope: string; state: string }[] | undefined, loaded: { name: string; command: string }[] = []) =>
    buildRows({
      disk: [
        disk({ name: 'clawd', isInstalled: true }),
        disk({ name: 'notes', isInstalled: true }),
        disk({ name: 'agent-radar', isInstalled: true }),
      ],
      loaded,
      plugins,
      panes: [],
      hidden: [],
      selfRoot: '/self',
    })
  const row = (rows: ReturnType<typeof buildRows>, name: string) => rows.find(one => one.name === name)

  test('a mod with no slash command is loaded when the engine lists it as on', () => {
    const rows = rowsOf([
      { name: 'clawd', scope: 'user', state: 'enabled' },
      { name: 'agent-radar@claude-code-mods', scope: 'user', state: 'enabled' },
    ])
    expect(row(rows, 'clawd')).toMatchObject({ status: 'loaded', command: '' })
    expect(row(rows, 'clawd')?.reason).toMatch(/^Loaded in this session; the path and version are the installed copy.s/)
    expect(row(rows, 'agent-radar')?.status).toBe('loaded')
    expect(row(rows, 'notes')).toMatchObject({ status: 'idle', isOff: false, hasError: false })
  })

  test('with no list from the engine, or a plugin it does not name, a slash command is the sign', () => {
    expect(row(rowsOf(undefined), 'clawd')?.status).toBe('idle')
    expect(row(rowsOf(undefined, [{ name: 'notes', command: 'notes' }]), 'notes')?.status).toBe('loaded')
    expect(row(rowsOf([{ name: 'clawd', scope: 'user', state: 'enabled' }], [{ name: 'notes', command: 'notes' }]), 'notes')?.status).toBe('loaded')
  })

  test('a mod the engine lists as turned off is told how to turn it on, not to reload', () => {
    const off = row(rowsOf([{ name: 'notes', scope: 'user', state: 'disabled' }]), 'notes')
    expect(off).toMatchObject({ status: 'idle', isOff: true })
    expect(off?.reason).toBe('Turned off: the engine lists it as disabled. Turn it on in /plugin, then run /reload-plugins.')
    expect(off && actionNote(off)).toBe('turned off')
    expect(off && unloadedNote(off)).toBe('notes is turned off. Turn it on in /plugin, then run /reload-plugins.')
  })

  test('a mod the engine lists with an error is said so, loaded or not', () => {
    const broken = row(rowsOf([{ name: 'notes', scope: 'user', state: 'failed' }]), 'notes')
    expect(broken).toMatchObject({ status: 'idle', hasError: true })
    expect(broken?.reason).toBe('Not loaded in this session. The engine reports an error loading it, which the debug log (claude --debug) names.')
    expect(broken && actionNote(broken)).toBe('load error')
    expect(broken && unloadedNote(broken)).toBe(
      'notes is not loaded. The engine reports an error loading it, which the debug log (claude --debug) names.',
    )
    const half = row(rowsOf([{ name: 'notes', scope: 'user', state: 'failed' }], [{ name: 'notes', command: 'notes' }]), 'notes')
    expect(half?.status).toBe('loaded')
    expect(half?.reason).toMatch(/^Loaded in this session, seen through \/notes.*The engine reports an error loading it/)
  })

  test('a plugin the engine lists that is no mod on disk gets no row, unless the dock knows its window', () => {
    const rows = buildRows({
      disk: [],
      loaded: [],
      plugins: [
        { name: 'cc-plugin-verbs', scope: 'builtin', state: 'enabled' },
        { name: 'gauntlet', scope: 'user', state: 'enabled' },
        { name: 'usage-meter', scope: 'user', state: 'enabled' },
        { name: 'agent-radar', scope: 'user', state: 'disabled' },
      ],
      panes: [],
      hidden: [],
      selfRoot: '/self',
    })
    expect(rows.map(one => one.name)).toEqual(['mod-dock', 'usage-meter'])
  })
})

describe('stored UI state', () => {
  test('a value from an older version gets the fields it lacks', () => {
    expect(uiOf({ isExpanded: true, focus: 'notes', picks: 3 })).toEqual({ isExpanded: true, focus: 'notes', picks: 3 })
    expect(uiOf({})).toEqual({ isExpanded: false, focus: '', picks: 0 })
    expect(uiOf(undefined)).toEqual({ isExpanded: false, focus: '', picks: 0 })
  })

  test('a whole value passes through unchanged, and a damaged field falls back', () => {
    const whole = { isExpanded: true, focus: 'a', picks: 2 }
    expect(uiOf(whole)).toEqual(whole)
    expect(uiOf({ picks: 'x', focus: 4 } as never)).toEqual({ isExpanded: false, focus: '', picks: 0 })
  })
})

// ---------------------------------------------------------------------------
// The mod in the engine

describe('the dock', () => {
  for (const surface of SURFACES) {
    describe(surface, () => {
      test('the band is one line: title, count summary and a Select over every mod', OPTIONS, async ($, on) => {
        const world = engine(on)
        await start($, world)
        const ui = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'AbovePrompt', props: BAND })
        expect(await ui.find({ type: 'Text', text: /^Mods$/ })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /^5 mods · 3 active · 2 not loaded$/ })).toBeDefined()
        const select = await ui.find({ type: 'Select', key: 'mods' })
        expect((select?.props.options as { value: string; label: string }[]).map(option => option.label)).toEqual([
          'pick a mod…',
          '● agent-radar (pick to open)',
          '● mod-dock (pick to open)',
          '● usage-meter (pick to open)',
          '○ conversation-atlas-plus (not loaded here)',
          '○ notes (not loaded here)',
        ])
        expect(await ui.find({ type: 'Button', key: 'mod-agent-radar' })).toBeUndefined()
        expect(await ui.find({ type: 'Text', text: /ENGINE BAND/ })).toBeDefined()
        await ui.unmount()
      })

      test('a narrow band shortens the summary', OPTIONS, async ($, on) => {
        const world = engine(on)
        await start($, world)
        const ui = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'AbovePrompt', props: { ...BAND, bodyColumns: 60 } })
        expect(await ui.find({ type: 'Text', text: /^3\/5 active$/ })).toBeDefined()
        await ui.unmount()
      })

      test('the chip row opens on request and shows each mod with its status', OPTIONS, async ($, on) => {
        const world = engine(on)
        await start($, world)
        const ui = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'AbovePrompt', props: BAND })
        await ui.press({ key: 'chips' })
        expect((await ui.find({ type: 'Button', key: 'mod-agent-radar' }))?.props.label).toBe('● agent-radar')
        expect((await ui.find({ type: 'Button', key: 'mod-notes' }))?.props.label).toBe('○ notes')
        expect((await ui.find({ type: 'Button', key: 'mod-notes' }))?.props.dimColor).toBe(true)
        expect((await ui.find({ type: 'Button', key: 'mod-mod-dock' }))?.props.label).toBe('● mod-dock')
        expect((await ui.find({ type: 'Button', key: 'chips' }))?.props.label).toBe('hide')
        await ui.press({ key: 'chips' })
        expect(await ui.find({ type: 'Button', key: 'mod-agent-radar' })).toBeUndefined()
        await ui.unmount()
      })

      test('picking a mod opens its window and picking it again closes it, and the chip says which', OPTIONS, async ($, on) => {
        const world = engine(on)
        await start($, world)
        const ui = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'AbovePrompt', props: BAND })
        await ui.press({ key: 'chips' })

        await ui.select({ key: 'mods', value: 'agent-radar' })
        expect(world.opened).toEqual([{ id: 'agents', title: 'Subagents' }])
        expect((await ui.find({ type: 'Button', key: 'mod-agent-radar' }))?.props.label).toBe('● agent-radar · open')
        expect((await ui.find({ type: 'Button', key: 'mod-agent-radar' }))?.props.variant).toBe('primary')

        await ui.select({ key: 'mods', value: 'agent-radar' })
        expect(world.closed).toEqual(['agents'])
        expect((await ui.find({ type: 'Button', key: 'mod-agent-radar' }))?.props.label).toBe('● agent-radar')

        await ui.press({ key: 'mod-usage-meter' })
        expect(world.opened.at(-1)).toEqual({ id: 'meter', title: 'Usage' })
        await ui.press({ key: 'mod-usage-meter' })
        expect(world.closed).toEqual(['agents', 'meter'])
        await ui.unmount()
      })

      test('the footer button counts the loaded mods and opens and closes the dock pane', OPTIONS, async ($, on) => {
        const world = engine(on)
        await start($, world)
        const ui = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'SessionMode', props: FOOTER })
        expect((await ui.find({ type: 'Button', key: 'dock-footer' }))?.props.label).toBe('Mods 3/5')
        expect(await ui.find({ type: 'Text', text: /ENGINE MODES/ })).toBeDefined()
        await ui.press({ key: 'dock-footer' })
        expect(world.opened).toEqual([{ id: 'dock', title: 'Mod dock' }])
        await ui.press({ key: 'dock-footer' })
        expect(world.closed).toEqual(['dock'])
        await ui.unmount()
      })

      test('the footer button stays out of the way when there are no other mods', OPTIONS, async ($, on) => {
        const world = engine(on, { files: {}, roots: ['/mods'], commands: [] })
        await start($, world)
        const ui = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'SessionMode', props: FOOTER })
        expect(await ui.find({ type: 'Text', text: /ENGINE MODES/ })).toBeDefined()
        expect(await ui.find({ type: 'Button', key: 'dock-footer' })).toBeUndefined()
        await ui.unmount()
      })

      test('another mod with a band of its own leaves the dock band in place', WITH_BAND_NEIGHBOUR, async ($, on) => {
        const world = engine(on)
        await start($, world)
        const band = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'AbovePrompt', props: BAND })
        expect(await band.find({ type: 'Text', text: /NEIGHBOUR BAND/ })).toBeDefined()
        expect(await band.find({ type: 'Select', key: 'mods' })).toBeDefined()
        expect(await band.find({ type: 'Text', text: /^5 mods · 3 active · 2 not loaded$/ })).toBeDefined()
        await band.unmount()
      })

      test('another mod that holds the band hides the dock band, and the footer button and pane still reach every mod', WITH_HOG, async ($, on) => {
        const world = engine(on)
        await start($, world)
        const band = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'AbovePrompt', props: BAND })
        expect(await band.find({ type: 'Text', text: /HOG BAND/ })).toBeDefined()
        expect(await band.find({ type: 'Select', key: 'mods' })).toBeUndefined()
        await band.unmount()

        const footer = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'SessionMode', props: FOOTER })
        await footer.press({ key: 'dock-footer' })
        expect(world.opened).toEqual([{ id: 'dock', title: 'Mod dock' }])
        await footer.unmount()

        const pane = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'Pane', requestId: 'dock', props: PANE })
        await pane.select({ key: 'mods', value: 'usage-meter' })
        expect(world.opened.at(-1)).toEqual({ id: 'meter', title: 'Usage' })
        await pane.press({ key: 'act-agent-radar' })
        expect(world.opened.at(-1)).toEqual({ id: 'agents', title: 'Subagents' })
        await pane.unmount()
      })

      test('the placeholder pick does nothing', OPTIONS, async ($, on) => {
        const world = engine(on)
        await start($, world)
        const ui = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'AbovePrompt', props: BAND })
        await ui.select({ key: 'mods', value: '@pick' })
        expect(world.opened).toEqual([])
        expect(world.closed).toEqual([])
        await ui.unmount()
      })

      test('a window another mod opens or closes shows on the chip', WITH_NEIGHBOUR, async ($, on) => {
        const world = engine(on)
        await start($, world)
        const ui = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'AbovePrompt', props: BAND })
        await ui.press({ key: 'chips' })

        await $.command.run(typed('radar'))
        await ui.redraw()
        expect((await ui.find({ type: 'Button', key: 'mod-agent-radar' }))?.props.label).toBe('● agent-radar · open')

        await $.command.run(typed('radar-close'))
        await ui.redraw()
        expect((await ui.find({ type: 'Button', key: 'mod-agent-radar' }))?.props.label).toBe('● agent-radar')
        await ui.unmount()
      })

      test('a loaded mod with no window of its own opens the dock pane on its details', OPTIONS, async ($, on) => {
        const world = engine(on, { commands: [command('radar', 'agent-radar'), command('notes', 'notes')] })
        await start($, world)
        const ui = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'AbovePrompt', props: BAND })
        await ui.press({ key: 'chips' })
        await ui.press({ key: 'mod-notes' })
        expect(world.opened).toEqual([{ id: 'dock', title: 'Mod dock' }])
        const pane = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'Pane', requestId: 'dock', props: PANE })
        expect(await pane.find({ type: 'Text', text: /^▶ ● notes$/ })).toBeDefined()
        expect(await pane.find({ type: 'Text', text: /^ {2}● agent-radar$/ })).toBeDefined()
        await pane.unmount()
        await ui.unmount()
      })

      test('the dock is in its own list and opens and closes its own pane', OPTIONS, async ($, on) => {
        const world = engine(on)
        await start($, world)
        const ui = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'AbovePrompt', props: BAND })
        await ui.select({ key: 'mods', value: 'mod-dock' })
        expect(world.opened).toEqual([{ id: 'dock', title: 'Mod dock' }])
        await ui.press({ key: 'chips' })
        expect((await ui.find({ type: 'Button', key: 'mod-mod-dock' }))?.props.label).toBe('● mod-dock · open')
        await ui.select({ key: 'mods', value: 'mod-dock' })
        expect(world.closed).toEqual(['dock'])
        await ui.unmount()
      })

      test('the band yields to a survey and shows nothing extra when there are no other mods', OPTIONS, async ($, on) => {
        const world = engine(on)
        await start($, world)
        const survey = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'AbovePrompt', props: { ...BAND, hasSurvey: true } })
        expect(await survey.find({ type: 'Text', text: /ENGINE BAND/ })).toBeDefined()
        expect(await survey.find({ type: 'Text', text: /^Mods$/ })).toBeUndefined()
        await survey.unmount()
      })

      test('with no mods on disk and none loaded the band stays out of the way', OPTIONS, async ($, on) => {
        const world = engine(on, { files: {}, roots: ['/mods'], commands: [] })
        await start($, world)
        const ui = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'AbovePrompt', props: BAND })
        expect(await ui.find({ type: 'Text', text: /ENGINE BAND/ })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /^Mods$/ })).toBeUndefined()
        expect(await ui.find({ type: 'Select', key: 'mods' })).toBeUndefined()
        await ui.unmount()
      })

      test('the pane lists every mod with its version, description, path and the reason for its status', OPTIONS, async ($, on) => {
        const world = engine(on)
        await start($, world)
        const ui = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'Pane', requestId: 'dock', props: PANE })
        expect(await ui.find({ type: 'Text', text: /^Mod dock$/ })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /^5 mods · 3 active · 2 not loaded$/ })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /mods folder: \/mods/ })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /^ {2}● agent-radar$/ })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /^v0\.3\.0$/ })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /^Skills band and a subagent pane\.$/ })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /^\/mods\/s1\/agent-radar \(2 copies\)$/ })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /Loaded in this session, seen through \/radar/ })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /^ {2}○ notes$/ })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /Only in a dev-mods folder/ })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /^ {2}● mod-dock$/ })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /hot-reload-on/ })).toBeUndefined()
        await ui.unmount()
      })

      test('the pane opens and closes a window, and refresh reads the folders again', OPTIONS, async ($, on) => {
        const world = engine(on)
        await start($, world)
        const ui = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'Pane', requestId: 'dock', props: PANE })
        expect((await ui.find({ type: 'Button', key: 'act-usage-meter' }))?.props.label).toBe('open')
        expect(await ui.find({ type: 'Button', key: 'act-notes' })).toBeUndefined()
        await ui.press({ key: 'act-usage-meter' })
        expect(world.opened).toEqual([{ id: 'meter', title: 'Usage' }])
        expect((await ui.find({ type: 'Button', key: 'act-usage-meter' }))?.props.label).toBe('close')
        await ui.press({ key: 'act-usage-meter' })
        expect(world.closed).toEqual(['meter'])

        world.files['/mods/s2/fresh/.claude-plugin/plugin.json'] = manifest('fresh', '0.0.1', 'New one.')
        world.commands = [...world.commands, command('fresh', 'fresh')]
        await ui.press({ key: 'refresh' })
        expect(await ui.find({ type: 'Text', text: /^ {2}● fresh$/ })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /^6 mods · 4 active · 2 not loaded$/ })).toBeDefined()
        await ui.unmount()
      })

      test('a folder that cannot be listed is said so, not hidden', OPTIONS, async ($, on) => {
        const world = engine(on, { isListFailing: true })
        await start($, world)
        const ui = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'Pane', requestId: 'dock', props: PANE })
        expect(await ui.find({ type: 'Text', text: /Could not list \/mods\./ })).toBeDefined()
        expect(await ui.find({ type: 'Text', text: /^ {2}● mod-dock$/ })).toBeDefined()
        await ui.unmount()
      })

      test('folders that start with a dot are not probed for a manifest', OPTIONS, async ($, on) => {
        const world = engine(on)
        world.files['/mods/s2/.claude/settings.json'] = '{}'
        await start($, world)
        expect(world.reads.some(path => path.includes('/.claude/'))).toBe(false)
        const pane = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'Pane', requestId: 'dock', props: PANE })
        expect(await pane.find({ type: 'Text', text: /^5 mods · 3 active · 2 not loaded$/ })).toBeDefined()
        await pane.unmount()
      })

      test('the dock reads and never writes', OPTIONS, async ($, on) => {
        const world = engine(on)
        await start($, world)
        const ui = await $.ui.mount({ plugin: 'mod-dock', surface, component: 'Pane', requestId: 'dock', props: PANE })
        await ui.press({ key: 'refresh' })
        await $.command.run(dockArgs('refresh'))
        expect(world.writes).toEqual([])
        await ui.unmount()
      })
    })
  }

  test('the hidden option names the mods to leave out', { options: { modsDir: '/mods', hidden: 'notes,usage-meter' } }, async ($, on) => {
    const world = engine(on)
    await start($, world)
    const ui = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'Pane', requestId: 'dock', props: PANE })
    expect(await ui.find({ type: 'Text', text: /notes/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /usage-meter/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /hot-reload-on/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^ {2}● mod-dock$/ })).toBeDefined()
    await ui.unmount()
  })

  test('/dock registers at session start and opens the pane', OPTIONS, async ($, on) => {
    const world = engine(on)
    await start($, world)
    expect(world.registered).toEqual(['dock'])
    const ran = await $.command.run(dockArgs(''))
    expect(ran.text).toBe('Mod dock opened: 5 mods · 3 active · 2 not loaded.')
    expect(world.opened).toEqual([{ id: 'dock', title: 'Mod dock' }])
  })

  test('/dock refresh reads again without opening the pane, and a stray word shows the usage', OPTIONS, async ($, on) => {
    const world = engine(on)
    await start($, world)
    const ran = await $.command.run(dockArgs('refresh'))
    expect(ran.text).toBe('Mod dock refreshed: 5 mods · 3 active · 2 not loaded.')
    expect(world.opened).toEqual([])
    expect((await $.command.run(dockArgs('nope'))).text).toContain('Usage: /dock')
  })

  test('a mod that registers a command later turns its row to loaded', WITH_NEIGHBOUR, async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.commands = [...world.commands, command('atlas', 'conversation-atlas-plus')]
    await $.command.run(typed('radar-late', 'atlas'))
    await world.clock.advance(500)
    const ui = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'Pane', requestId: 'dock', props: PANE })
    expect(await ui.find({ type: 'Text', text: /^ {2}● conversation-atlas-plus$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^5 mods · 4 active · 1 not loaded$/ })).toBeDefined()
    await ui.unmount()
  })

  test('the version and path shown for an installed mod are the installed copy’s, read in place or from its install folder', OPTIONS, async ($, on) => {
    const world = engine(on)
    const plugin = (path: string, name: string, version: string, hooks = true) => {
      world.files[`${path}/.claude-plugin/plugin.json`] = manifest(name, version, `${name} installed.`)
      if (hooks) world.files[`${path}/hooks/hooks.json`] = '{ "modules": ["./register.tsx"] }'
    }
    plugin('/market/agent-radar', 'agent-radar', '0.4.0')
    plugin('/cache/usage-meter/0.2.0', 'usage-meter', '0.2.0')
    plugin('/market/notes', 'notes', '0.9.0')
    plugin('/cache/skills-only/1', 'skills-only', '1.0.0', false)
    world.files['/plugins/known_marketplaces.json'] = JSON.stringify({
      'claude-code-mods': { source: { source: 'directory', path: '/market' }, installLocation: '/market' },
    })
    const entry = (installPath: string) => [{ scope: 'user', installPath }]
    world.files['/plugins/installed_plugins.json'] = JSON.stringify({
      version: 2,
      plugins: {
        'agent-radar@claude-code-mods': entry('/cache/agent-radar/0.4.0'),
        'usage-meter@claude-code-mods': entry('/cache/usage-meter/0.2.0'),
        'notes@claude-code-mods': entry('/cache/notes/0.9.0'),
        'skills-only@claude-code-mods': entry('/cache/skills-only/1'),
      },
    })
    await start($, world)
    const pane = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'Pane', requestId: 'dock', props: PANE })
    // agent-radar: dev copies are 0.3.0 and 0.2.0, the installed folder (in place) is 0.4.0
    expect(await pane.find({ type: 'Text', text: /^v0\.4\.0$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^\/market\/agent-radar \(3 copies\)$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /seen through \/radar; the path and version are the installed copy.s/ })).toBeDefined()
    // usage-meter: no in-place folder, so the install copy
    expect(await pane.find({ type: 'Text', text: /^v0\.2\.0$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^\/cache\/usage-meter\/0\.2\.0 \(2 copies\)$/ })).toBeDefined()
    // a plugin without a hooks module is not listed
    expect(await pane.find({ type: 'Text', text: /skills-only/ })).toBeUndefined()
    // an installed mod that is not loaded: told to reload, offered no button, and nothing is written
    expect(await pane.find({ type: 'Text', text: /^Installed, but not loaded in this session\. \/reload-plugins loads it\.$/ })).toBeDefined()
    expect(await pane.find({ type: 'Button', key: 'act-notes' })).toBeUndefined()
    const before = JSON.stringify(world.files)
    await pane.select({ key: 'mods', value: 'notes' })
    expect(world.writes).toEqual([])
    expect(JSON.stringify(world.files)).toBe(before)
    expect(world.toasts).toEqual(['notes is installed but not loaded in this session. Run /reload-plugins.'])
    await pane.unmount()
  })

  test('a pick of a mod that is not loaded only says what to do: nothing is written, whether it is installed, in the marketplace folder or only in a dev-mods folder', OPTIONS, async ($, on) => {
    const world = engine(on)
    const plugin = (path: string, name: string) => {
      world.files[`${path}/.claude-plugin/plugin.json`] = manifest(name, '1.0.0')
      world.files[`${path}/hooks/hooks.json`] = '{ "modules": ["./register.tsx"] }'
      world.files[`${path}/hooks/register.tsx`] = 'export const register = () => {}'
    }
    plugin('/market/installed-mod', 'installed-mod')
    plugin('/market/fresh-mod', 'fresh-mod')
    // a plugin in the marketplace folder that has no hooks module is not a mod, so it is not listed
    world.files['/market/skills-only/.claude-plugin/plugin.json'] = manifest('skills-only', '1.0.0')
    world.files['/plugins/known_marketplaces.json'] = JSON.stringify({
      'claude-code-mods': { source: { source: 'directory', path: '/market' }, installLocation: '/market' },
    })
    world.files['/plugins/installed_plugins.json'] = JSON.stringify({
      version: 2,
      plugins: { 'installed-mod@claude-code-mods': [{ scope: 'user', installPath: '/cache/installed-mod/1.0.0' }] },
    })
    await start($, world)
    const ui = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'AbovePrompt', props: BAND })
    await ui.press({ key: 'chips' })
    expect(await ui.find({ type: 'Button', key: 'mod-skills-only' })).toBeUndefined()
    const before = JSON.stringify(world.files)

    await ui.select({ key: 'mods', value: 'installed-mod' })
    await ui.press({ key: 'mod-fresh-mod' })
    await ui.select({ key: 'mods', value: 'notes' })

    expect(world.toasts).toEqual([
      'installed-mod is installed but not loaded in this session. Run /reload-plugins.',
      'fresh-mod is not installed. Run /plugin install fresh-mod@claude-code-mods.',
      'notes is not installed: it is only in /mods/s2/notes. To load it for one session, start Claude Code with --plugin-dir and that folder.',
    ])
    expect(world.writes).toEqual([])
    expect(JSON.stringify(world.files)).toBe(before)
    expect(world.opened).toEqual([])
    expect((await ui.find({ type: 'Button', key: 'mod-fresh-mod' }))?.props.label).toBe('○ fresh-mod')
    await ui.unmount()
  })

  test('a missing or unreadable registry changes nothing', OPTIONS, async ($, on) => {
    const world = engine(on)
    world.files['/plugins/installed_plugins.json'] = 'not json'
    await start($, world)
    const pane = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'Pane', requestId: 'dock', props: PANE })
    expect(await pane.find({ type: 'Text', text: /^5 mods · 3 active · 2 not loaded$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^v0\.3\.0$/ })).toBeDefined()
    await pane.unmount()
  })

  test('a mod made after the dock started shows within a minute, with no click', OPTIONS, async ($, on) => {
    const world = engine(on)
    await start($, world)
    const ui = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'AbovePrompt', props: BAND })
    expect(await ui.find({ type: 'Text', text: /^5 mods · 3 active · 2 not loaded$/ })).toBeDefined()
    world.files['/mods/s2/fresh/.claude-plugin/plugin.json'] = manifest('fresh', '0.0.1', 'New one.')
    await world.clock.advance(RESCAN_MS)
    expect(await ui.find({ type: 'Text', text: /^6 mods · 3 active · 3 not loaded$/ })).toBeDefined()
    await ui.press({ key: 'chips' })
    expect((await ui.find({ type: 'Button', key: 'mod-fresh' }))?.props.label).toBe('○ fresh')
    await ui.unmount()
  })

  test('a mod made in this session shows as soon as it registers its command, not a minute later', WITH_NEIGHBOUR, async ($, on) => {
    const world = engine(on)
    await start($, world)
    world.files['/mods/s2/fresh2/.claude-plugin/plugin.json'] = manifest('fresh2', '0.0.1')
    world.commands = [...world.commands, command('fresh2', 'fresh2')]
    await $.command.run(typed('radar-late', 'fresh2'))
    await world.clock.advance(500)
    const pane = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'Pane', requestId: 'dock', props: PANE })
    expect(await pane.find({ type: 'Text', text: /^ {2}● fresh2$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^6 mods · 4 active · 2 not loaded$/ })).toBeDefined()
    await pane.unmount()
  })

  test('a rescan that finds nothing new draws nothing', OPTIONS, async ($, on) => {
    const world = engine(on)
    await start($, world)
    const ui = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'AbovePrompt', props: BAND })
    const before = world.bandDraws
    await world.clock.advance(RESCAN_MS * 5)
    expect(world.bandDraws).toBe(before)
    world.files['/mods/s2/fresh/.claude-plugin/plugin.json'] = manifest('fresh', '0.0.1')
    await world.clock.advance(RESCAN_MS)
    expect(world.bandDraws).toBeGreaterThan(before)
    await ui.unmount()
  })

  // A hot reload keeps `$.state` as the older version wrote it, so a field added since is missing from what is stored.
  test('state kept by an older version, without the newer fields, still draws and answers', OPTIONS, async ($, on) => {
    const world = engine(on)
    on('state.get', { plugin: 'mod-dock', key: 'ui' }, () => ({
      value: { value: { isExpanded: true, focus: 'notes', picks: 3 }, version: 1 },
    }))
    await start($, world)
    const ran = await $.command.run(dockArgs(''))
    expect(ran.text).toBe('Mod dock opened: 5 mods · 3 active · 2 not loaded.')
    const band = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'AbovePrompt', props: BAND })
    expect(await band.find({ type: 'Select', key: 'mods' })).toBeDefined()
    expect(await band.find({ type: 'Button', key: 'mod-notes' })).toBeDefined()
    await band.unmount()
    const pane = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'Pane', requestId: 'dock', props: PANE })
    expect(await pane.find({ type: 'Text', text: /^▶ ○ notes$/ })).toBeDefined()
    await pane.unmount()
  })

  test('a /clear forgets which windows were open', WITH_NEIGHBOUR, async ($, on) => {
    const world = engine(on)
    await start($, world)
    await $.command.run(typed('radar'))
    await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } } as never)
    const ui = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'AbovePrompt', props: BAND })
    await ui.press({ key: 'chips' })
    expect((await ui.find({ type: 'Button', key: 'mod-agent-radar' }))?.props.label).toBe('● agent-radar')
    await ui.unmount()
  })
})

// ---------------------------------------------------------------------------
// Where the dock looks when no folder is named

const MODULE = '{ "modules": ["./register.tsx"] }'

/**
 * A Claude folder as installs from a marketplace leave it: the registry, the marketplace as fetched from its repository,
 * and each installed plugin's copy in the cache. Four mods and one plugin of skills alone are installed, and the
 * marketplace holds a fifth mod that is not. There is no dev-mods folder.
 */
function installed(claude: string, sep = '/'): Pick<World, 'files' | 'roots'> {
  const join = (...parts: string[]): string => parts.join(sep)
  const files: Record<string, string> = {}
  const plugin = (dir: string, name: string, version: string, isMod = true): void => {
    files[join(dir, '.claude-plugin', 'plugin.json')] = manifest(name, version, `${name} from the marketplace.`)
    if (isMod) files[join(dir, 'hooks', 'hooks.json')] = MODULE
    else files[join(dir, 'skills', name, 'SKILL.md')] = '# a skill'
  }
  const records: Record<string, unknown> = {}
  const install = (name: string, version: string, isMod = true): void => {
    const installPath = join(claude, 'plugins', 'cache', 'claude-code-mods', name, version)
    plugin(installPath, name, version, isMod)
    records[`${name}@claude-code-mods`] = [{ scope: 'user', installPath, version }]
  }
  install('agent-radar', '0.4.0')
  install('clawd', '0.1.0')
  install('gauntlet', '0.4.1', false)
  install('mod-dock', '0.5.0')
  install('usage-meter', '0.2.0')
  const fetched = join(claude, 'plugins', 'marketplaces', 'claude-code-mods')
  plugin(join(fetched, 'session-pulse'), 'session-pulse', '0.3.0')
  files[join(claude, 'plugins', 'installed_plugins.json')] = JSON.stringify({ version: 2, plugins: records })
  files[join(claude, 'plugins', 'known_marketplaces.json')] = JSON.stringify({
    'claude-code-mods': { source: { source: 'github', repo: 'pk-cr/claude-code-mods' }, installLocation: fetched },
  })

  return { files, roots: [] }
}

/**
 * The session those installs give: every plugin is loaded but usage-meter, which was installed after the session
 * started. clawd owns no slash command, so only the engine's plugin list shows it.
 */
const SESSION: Pick<World, 'commands' | 'plugins'> = {
  commands: [command('radar', 'agent-radar'), command('gauntlet:gauntlet', 'gauntlet')],
  plugins: [
    { name: 'mod-dock', scope: 'user', state: 'enabled' },
    { name: 'agent-radar', scope: 'user', state: 'enabled' },
    { name: 'clawd', scope: 'user', state: 'enabled' },
    { name: 'gauntlet', scope: 'user', state: 'enabled' },
    { name: 'cc-plugin-verbs', scope: 'builtin', state: 'enabled' },
  ],
}

const HOME = '/Users/pat'

/** The lines the pane draws in yellow: what the scan says went wrong. */
async function problems(pane: { findAll: (query: { type: string }) => Promise<{ props: Record<string, unknown>; text: string }[]> }): Promise<string[]> {
  return (await pane.findAll({ type: 'Text' })).filter(one => one.props.color === 'yellow').map(one => one.text)
}

// No test here names a mods folder: each gets the manifest's defaults, and says where the home folder is through the environment.
describe('the dock with no folder named', () => {
  test('a marketplace install with no dev-mods folder lists the installed mods with their versions and marks the loaded ones', async ($, on) => {
    const world = engine(on, { ...installed(`${HOME}/.claude`), ...SESSION, env: { HOME } })
    await start($, world)
    const pane = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'Pane', requestId: 'dock', props: PANE })
    expect(await pane.find({ type: 'Text', text: /^4 mods · 3 active · 1 not loaded$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^installed plugins: \/Users\/pat\/\.claude\/plugins$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^ {2}● agent-radar$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^v0\.4\.0$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^\/Users\/pat\/\.claude\/plugins\/cache\/claude-code-mods\/agent-radar\/0\.4\.0$/ })).toBeDefined()
    // clawd owns no slash command: the engine's plugin list says it is loaded
    expect(await pane.find({ type: 'Text', text: /^ {2}● clawd$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^ {2}● mod-dock$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^v0\.5\.0$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^ {2}○ usage-meter$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^Installed, but not loaded in this session\. \/reload-plugins loads it\.$/ })).toBeDefined()
    // a plugin with no hooks module is not a mod, and the marketplace's other mods are /plugin's to show
    expect(await pane.find({ type: 'Text', text: /gauntlet/ })).toBeUndefined()
    expect(await pane.find({ type: 'Text', text: /session-pulse/ })).toBeUndefined()
    // a dev-mods folder that is not there is normal: nothing is reported, and nothing is looked for under the old default
    expect(await problems(pane)).toEqual([])
    expect(world.lists.filter(path => path.includes('hot-reload-on'))).toEqual([])
    await pane.select({ key: 'mods', value: 'usage-meter' })
    expect(world.toasts).toEqual(['usage-meter is installed but not loaded in this session. Run /reload-plugins.'])
    expect(world.writes).toEqual([])
    await pane.unmount()
  })

  test('the band and the footer button show for a marketplace install', async ($, on) => {
    const world = engine(on, { ...installed(`${HOME}/.claude`), ...SESSION, env: { HOME } })
    await start($, world)
    const band = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'AbovePrompt', props: BAND })
    const select = await band.find({ type: 'Select', key: 'mods' })
    expect((select?.props.options as { value: string; label: string }[]).map(option => option.label)).toEqual([
      'pick a mod…',
      '● agent-radar (pick to open)',
      '● clawd (pick for details)',
      '● mod-dock (pick to open)',
      '○ usage-meter (installed, not loaded here)',
    ])
    await band.unmount()
    const footer = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'SessionMode', props: FOOTER })
    expect((await footer.find({ type: 'Button', key: 'dock-footer' }))?.props.label).toBe('Mods 3/4')
    await footer.unmount()
  })

  test('where the host serves no plugin list, the slash commands alone say what is loaded', async ($, on) => {
    const world = engine(on, { ...installed(`${HOME}/.claude`), ...SESSION, plugins: undefined, env: { HOME } })
    await start($, world)
    const pane = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'Pane', requestId: 'dock', props: PANE })
    expect(await pane.find({ type: 'Text', text: /^4 mods · 2 active · 2 not loaded$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^ {2}● agent-radar$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^ {2}○ clawd$/ })).toBeDefined()
    await pane.unmount()
  })

  test('a dev-mods folder under the home folder is listed without being named', async ($, on) => {
    const world = engine(on, { ...fixture('/home/dev/.claude/dev-mods'), env: { HOME: '/home/dev' } })
    await start($, world)
    const pane = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'Pane', requestId: 'dock', props: PANE })
    expect(await pane.find({ type: 'Text', text: /^5 mods · 3 active · 2 not loaded$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^mods folder: \/home\/dev\/\.claude\/dev-mods$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^\/home\/dev\/\.claude\/dev-mods\/s1\/agent-radar \(2 copies\)$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /hot-reload-on/ })).toBeUndefined()
    expect(await problems(pane)).toEqual([])
    await pane.unmount()
  })

  test('a home outside /Users and /home is found: /root holds the registry and a dev-mods folder', async ($, on) => {
    const dev = fixture('/root/.claude/dev-mods')
    const world = engine(on, { files: { ...installed('/root/.claude').files, ...dev.files }, roots: dev.roots, ...SESSION, env: { HOME: '/root' } })
    await start($, world)
    const pane = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'Pane', requestId: 'dock', props: PANE })
    expect(await pane.find({ type: 'Text', text: /^6 mods · 3 active · 3 not loaded$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^installed plugins: \/root\/\.claude\/plugins · mods folder: \/root\/\.claude\/dev-mods$/ })).toBeDefined()
    // the installed copy is the one shown, over the two copies in session folders
    expect(await pane.find({ type: 'Text', text: /^\/root\/\.claude\/plugins\/cache\/claude-code-mods\/agent-radar\/0\.4\.0 \(3 copies\)$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^\/root\/\.claude\/dev-mods\/s2\/notes$/ })).toBeDefined()
    expect(await problems(pane)).toEqual([])
    await pane.unmount()
  })

  test('a Windows home is found from USERPROFILE, and its paths keep their backslashes', async ($, on) => {
    const claude = 'C:\\Users\\pat\\.claude'
    const world = engine(on, { ...installed(claude, '\\'), ...SESSION, env: { USERPROFILE: 'C:\\Users\\pat' } })
    world.files[`${claude}\\dev-mods\\s1\\notes\\.claude-plugin\\plugin.json`] = manifest('notes', '0.4.2', 'Keeps notes.')
    await start($, world)
    const pane = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'Pane', requestId: 'dock', props: PANE })
    expect(await pane.find({ type: 'Text', text: /^5 mods · 3 active · 2 not loaded$/ })).toBeDefined()
    expect((await pane.find({ type: 'Text', text: 'installed plugins:' }))?.text).toBe(`installed plugins: ${claude}\\plugins · mods folder: ${claude}\\dev-mods`)
    expect(await pane.find({ type: 'Text', text: `${claude}\\plugins\\cache\\claude-code-mods\\agent-radar\\0.4.0` })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: `${claude}\\dev-mods\\s1\\notes` })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^ {2}● clawd$/ })).toBeDefined()
    expect(await problems(pane)).toEqual([])
    await pane.unmount()
  })

  test('CLAUDE_CONFIG_DIR names the Claude folder when it is set', async ($, on) => {
    const world = engine(on, { ...installed('/srv/claude'), ...SESSION, env: { HOME, CLAUDE_CONFIG_DIR: '/srv/claude' } })
    await start($, world)
    const pane = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'Pane', requestId: 'dock', props: PANE })
    expect(await pane.find({ type: 'Text', text: /^4 mods · 3 active · 1 not loaded$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^installed plugins: \/srv\/claude\/plugins$/ })).toBeDefined()
    expect(await problems(pane)).toEqual([])
    await pane.unmount()
  })

  test('with nothing installed and no dev-mods folder, nothing is listed and nothing is reported', async ($, on) => {
    const world = engine(on, { files: {}, roots: [], commands: [], env: { HOME } })
    await start($, world)
    const band = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'AbovePrompt', props: BAND })
    expect(await band.find({ type: 'Select', key: 'mods' })).toBeUndefined()
    await band.unmount()
    const pane = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'Pane', requestId: 'dock', props: PANE })
    expect(await pane.find({ type: 'Text', text: /^1 mod · 1 active$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^No installed plugins and no dev-mods folder were found\.$/ })).toBeDefined()
    expect(await problems(pane)).toEqual([])
    await pane.unmount()
  })

  test('a dev-mods folder that is there and cannot be listed is said so', async ($, on) => {
    const world = engine(on, { ...fixture(`${HOME}/.claude/dev-mods`), isListFailing: true, env: { HOME } })
    await start($, world)
    const pane = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'Pane', requestId: 'dock', props: PANE })
    expect(await problems(pane)).toEqual(['Could not list /Users/pat/.claude/dev-mods.'])
    await pane.unmount()
  })

  test('a mods folder stored as the old default, hot-reload-on, counts as not named', { options: { modsDir: 'hot-reload-on' } }, async ($, on) => {
    const world = engine(on, { ...installed(`${HOME}/.claude`), ...SESSION, env: { HOME } })
    await start($, world)
    const pane = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'Pane', requestId: 'dock', props: PANE })
    expect(await pane.find({ type: 'Text', text: /^4 mods · 3 active · 1 not loaded$/ })).toBeDefined()
    expect(await problems(pane)).toEqual([])
    expect(world.lists.filter(path => path.includes('hot-reload-on'))).toEqual([])
    await pane.unmount()
  })

  test('beside the dock only a folder with a hooks module is a mod, and it is said to be not installed', async ($, on) => {
    const world = engine(on, { ...installed(`${HOME}/.claude`), ...SESSION, env: { HOME } })
    await start($, world)
    // The dock lists the folder it sits in, wherever this repository is checked out: the one listed folder outside the Claude folder.
    const beside = world.lists.find(path => !path.startsWith(`${HOME}/.claude`))
    // In a session's dev-mods folder or in the plugin cache the dock has no neighbours to scan, so there is nothing to check.
    if (beside === undefined) return
    const sep = beside.includes('\\') ? '\\' : '/'
    const at = (...parts: string[]): string => [beside, ...parts].join(sep)
    world.files[at('side-mod', '.claude-plugin', 'plugin.json')] = manifest('side-mod', '0.1.0')
    world.files[at('side-mod', 'hooks', 'hooks.json')] = MODULE
    world.files[at('skills-only', '.claude-plugin', 'plugin.json')] = manifest('skills-only', '1.0.0')
    world.files[at('skills-only', 'skills', 'one', 'SKILL.md')] = '# a skill'
    world.files[at('art', 'readme.txt')] = 'not a plugin'
    expect((await $.command.run(dockArgs('refresh'))).text).toBe('Mod dock refreshed: 5 mods · 3 active · 2 not loaded.')
    const pane = await $.ui.mount({ plugin: 'mod-dock', surface: 'terminal', component: 'Pane', requestId: 'dock', props: PANE })
    expect(await pane.find({ type: 'Text', text: /^ {2}○ side-mod$/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /skills-only/ })).toBeUndefined()
    expect(await pane.find({ type: 'Text', text: /^In the folder the dock is in, but not installed/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /dev-mods folder|sync\.sh/ })).toBeUndefined()
    await pane.select({ key: 'mods', value: 'side-mod' })
    expect(world.toasts).toEqual([
      `side-mod is not installed: it is only in ${at('side-mod')}. To load it for one session, start Claude Code with --plugin-dir and that folder.`,
    ])
    await pane.unmount()
  })
})

describe('the rescan timer', () => {
  test('a second session start does not leave two rescans running', OPTIONS, async ($, on) => {
    const world = engine(on)
    await start($, world)
    await start($, world)
    const scans = (): number => world.lists.filter(path => path === '/mods').length
    const before = scans()
    await world.clock.advance(RESCAN_MS)
    expect(scans() - before).toBe(1)
    await world.clock.advance(RESCAN_MS)
    expect(scans() - before).toBe(2)
  })
})
