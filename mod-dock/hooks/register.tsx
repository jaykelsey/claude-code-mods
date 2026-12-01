// mod-dock: a one-line band above the prompt that lists your mods, marks which
// are loaded in this session and opens or closes each mod's window, plus a
// /dock pane with the full list and details. A pick of a mod that is not loaded
// opens nothing and says what to do: the dock never installs or loads a mod.
//
// What it reads: the engine's installed-plugin registry and marketplace list
// (two JSON files in the plugins folder), each mod's manifest and hooks.json on
// disk (`$.fs.list`, `$.fs.read`, `$.fs.exists`), the engine's own plugin list
// (`engine.plugins` in `$.state`: names and whether each is on), the
// slash-command list (`$.command.list`, names and owning plugin only), three
// environment variables that say where Claude Code keeps its files
// (`CLAUDE_CONFIG_DIR`, `HOME`, `USERPROFILE`) and the `ui.open` and `ui.close`
// events (a pane id and who closed it). It never reads a prompt, an answer or
// thinking text.
//
// It writes nothing: no `$.fs.write`, no `$.env.set`, and no network, process,
// settings, tool, prompt or store call. It logs nothing.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { DockUi, Scan } from '../types'
import {
  DOCK_PANE,
  DOCK_TITLE,
  HOOKS,
  MANIFEST,
  RESCAN_MS,
  buildRows,
  footerLabel,
  hasModules,
  hiddenNames,
  installedPlaces,
  joinPath,
  loadedFrom,
  mergeCopies,
  notSeenNote,
  othersOf,
  parseInstalled,
  parseManifest,
  parseMarkets,
  planOf,
  sameDisk,
  sameLoaded,
  sameScan,
  summaryOf,
  uiOf,
  unloadedNote,
} from './dock'
import type { Env, Found, Row } from './dock'
import { Band, Footer, Panel } from './views'

const disk = atom({ plugin: 'mod-dock', key: 'disk' } as const, [])
const loaded = atom({ plugin: 'mod-dock', key: 'loaded' } as const, [])
const panes = atom({ plugin: 'mod-dock', key: 'panes' } as const, [])
const ui = atom({ plugin: 'mod-dock', key: 'ui' } as const, { isExpanded: false, focus: '', picks: 0 } satisfies DockUi)
const scan = atom({ plugin: 'mod-dock', key: 'scan' } as const, { at: 0, devMods: '', sessionDir: '', error: '' } satisfies Scan)

/** The engine's own list of the plugins the session loaded: read-only, and undefined where the host serves none. */
const enginePlugins = { plugin: 'engine', key: 'plugins' } as const

/** What the options hold: the mods to leave out, and the mods folder the person named. */
type Opts = { hidden: readonly string[]; modsDir: string }

/** Runs a step that may fail and answers undefined when it does: a dock step never breaks a turn. */
async function guard<T>(run: () => Promise<T>): Promise<T | undefined> {
  try {
    return await run()
  } catch {
    return undefined
  }
}

// ---------------------------------------------------------------------------
// Reading mods

/** Reads the three variables that say where Claude Code keeps its files. One the session may not read counts as unset. */
async function envOf($: EngineInterface): Promise<Env> {
  return {
    configDir: await guard(() => $.env.get('CLAUDE_CONFIG_DIR')),
    home: await guard(() => $.env.get('HOME')),
    profile: await guard(() => $.env.get('USERPROFILE')),
  }
}

/** Whether a plugin folder is a mod: its hooks.json names a hooks module. */
async function isMod($: EngineInterface, path: string): Promise<boolean> {
  const hooks = await guard(() => $.fs.read(joinPath(path, ...HOOKS)))

  return hasModules(typeof hooks === 'string' ? hooks : undefined)
}

/**
 * What a folder of mods is to the scan: a session's own folder in dev-mods (`isSession` for the one this session loads), a
 * marketplace by its name, or the folder the dock itself sits in.
 */
type Place = { isSession?: boolean; market?: string; isBeside?: boolean }

/**
 * The mods one folder holds: each sub-folder with a readable `.claude-plugin/plugin.json`. A session's folder holds only mods.
 * A marketplace folder and the dock's own folder also hold plugins that are not mods (skills, commands, an MCP server), so
 * there a sub-folder counts only when its hooks.json names a hooks module.
 */
async function foundIn($: EngineInterface, dir: string, place: Place): Promise<Found[]> {
  const entries = (await guard(() => $.fs.list(dir))) ?? []
  const found = await Promise.all(
    entries
      // A mod's folder never starts with a dot: `.claude` and `.claude-plugin` sit beside the mods in a mods folder.
      .filter(entry => entry.kind === 'dir' && !entry.name.startsWith('.'))
      .map(async (entry): Promise<Found | undefined> => {
        const path = joinPath(dir, entry.name)
        if ((place.market !== undefined || place.isBeside === true) && !(await isMod($, path))) return undefined
        const text = await guard(() => $.fs.read(joinPath(path, ...MANIFEST)))
        const manifest = typeof text === 'string' ? parseManifest(text) : undefined
        if (manifest === undefined) return undefined

        return {
          ...manifest,
          path,
          isSession: place.isSession === true,
          ...(place.market !== undefined && { isMarket: true, market: place.market }),
          ...(place.isBeside === true && { isBeside: true }),
        }
      }),
  )

  return found.filter((one): one is Found => one !== undefined)
}

/**
 * The mods the engine installs: the registry names each installed plugin's folder (a plugin whose marketplace is a folder on
 * disk is read in place there, so that folder's manifest is the version a session loads), and each such marketplace also
 * holds the mods that could be installed from it. Plugins without a hooks module are not mods. `hasRegistry` says whether
 * the registry file was there to read.
 */
async function registryFound($: EngineInterface, dir: string): Promise<{ found: Found[]; hasRegistry: boolean }> {
  if (dir === '') return { found: [], hasRegistry: false }
  const registry = await guard(() => $.fs.read(joinPath(dir, 'installed_plugins.json')))
  const markets = parseMarkets(await guard(() => $.fs.read(joinPath(dir, 'known_marketplaces.json'))))
  const installed = await Promise.all(
    parseInstalled(typeof registry === 'string' ? registry : undefined).map(async (one): Promise<Found | undefined> => {
      for (const path of installedPlaces(one, markets)) {
        if (!(await isMod($, path))) continue
        const text = await guard(() => $.fs.read(joinPath(path, ...MANIFEST)))
        const manifest = typeof text === 'string' ? parseManifest(text) : undefined
        if (manifest !== undefined) return { ...manifest, path, isSession: false, isInstalled: true, market: one.market }
      }

      return undefined
    }),
  )
  const folders = await Promise.all([...markets].map(([market, place]) => foundIn($, place, { market })))
  const found = [...installed.filter((one): one is Found => one !== undefined), ...folders.flat()]

  return { found, hasRegistry: typeof registry === 'string' }
}

/**
 * Reads the installed plugins, the dev-mods folder with every session folder in it, and the folder the dock sits in, and
 * keeps one entry per mod name.
 */
async function scanDisk($: EngineInterface, override: string): Promise<void> {
  const plan = planOf($.plugin.root, override, await envOf($))
  const found: Found[] = []
  const problems: string[] = []
  let devMods = plan.devMods
  if (plan.devMods !== '') {
    const sessions = await guard(() => $.fs.list(plan.devMods))
    if (sessions !== undefined) {
      const groups = await Promise.all(
        sessions
          .filter(entry => entry.kind === 'dir')
          .map(entry => foundIn($, joinPath(plan.devMods, entry.name), { isSession: entry.name === plan.sessionId })),
      )
      for (const group of groups) found.push(...group)
    } else if (plan.isNamed || (await guard(() => $.fs.exists(plan.devMods))) === true) {
      problems.push(`Could not list ${plan.devMods}.`)
    } else {
      // Claude Code makes its dev-mods folder when a session first writes a mod, so one that is not there is no fault.
      devMods = ''
    }
  }
  if (plan.flat !== '') found.push(...(await foundIn($, plan.flat, { isBeside: true })))
  const registry = await registryFound($, plan.plugins)
  found.push(...registry.found)
  if (plan.plugins === '') {
    problems.push('Could not work out where Claude Code keeps its files, so installed mods are not listed. Set Mods folder in /config.')
  }
  // State is written only when the scan found something new, so a scan that changes nothing redraws nothing.
  if (found.length > 0 || problems.length === 0) {
    const mods = mergeCopies(found)
    if (!sameDisk(await read($, disk), mods)) await update($, disk, () => mods)
  }
  const now: Scan = {
    at: await $.clock.now(),
    devMods,
    plugins: registry.hasRegistry ? plan.plugins : '',
    sessionDir: devMods === '' || plan.sessionId === '' ? '' : joinPath(devMods, plan.sessionId),
    error: problems.join(' '),
  }
  if (!sameScan(await read($, scan), now)) await update($, scan, () => now)
}

/** The UI value with every field filled: a hot reload keeps what an older version stored, which may lack newer fields. */
async function uiNow($: EngineInterface): Promise<DockUi> {
  return uiOf(await read($, ui))
}

async function rowsOf($: EngineInterface, hidden: readonly string[]): Promise<Row[]> {
  return buildRows({
    disk: await read($, disk),
    loaded: await read($, loaded),
    // Read while a band or pane draws, this has the engine draw it again when a plugin is loaded, turned off or reloaded.
    plugins: await guard(() => read($, enginePlugins)),
    panes: await read($, panes),
    hidden,
    selfRoot: $.plugin.root,
  })
}

// ---------------------------------------------------------------------------
// Opening and closing windows

async function showDock($: EngineInterface): Promise<boolean> {
  const opened = await $.ui.open({ id: DOCK_PANE, title: DOCK_TITLE })
  await update($, panes, list => (list.includes(DOCK_PANE) ? list : [...list, DOCK_PANE]))

  return opened.isPlaced
}

/** Opens a loaded mod's window, or the dock's detail view for a mod that has no window of its own. */
async function showWindow($: EngineInterface, row: Row): Promise<void> {
  const win = row.window
  if (win === undefined) {
    await update($, ui, value => ({ ...uiOf(value), focus: row.name }))
    await guard(() => showDock($))

    return
  }
  try {
    const opened = await $.ui.open({ id: win.pane, title: win.title })
    await update($, panes, list => (list.includes(win.pane) ? list : [...list, win.pane]))
    if (!opened.isPlaced) $.ui.toast(`${row.name} waits for room: ${opened.reason}`)
  } catch {
    const hint = row.command === '' ? '' : `; try /${row.command}`
    $.ui.toast(`${row.name} would not open from the dock${hint}`)
  }
}

/** Closes a loaded mod's window, or opens it when it is shut. A mod with no window of its own shows in the dock's pane. */
async function flipWindow($: EngineInterface, row: Row): Promise<void> {
  const win = row.window
  if (win === undefined || !row.isOpen) {
    await showWindow($, row)

    return
  }
  try {
    await $.ui.close({ id: win.pane })
    await update($, panes, list => list.filter(id => id !== win.pane))
  } catch {
    const hint = row.command === '' ? '' : `; try /${row.command}`
    $.ui.toast(`${row.name} would not close from the dock${hint}`)
  }
}

/** Reads which plugins own a slash command: a sign of what is loaded, and the command the dock names for each mod. */
async function refreshLoaded($: EngineInterface): Promise<void> {
  const commands = await guard(() => $.command.list())
  if (commands === undefined) return
  const now = loadedFrom(commands)
  if (!sameLoaded(await read($, loaded), now)) await update($, loaded, () => now)
}

/** Reads the folders and the command list again: a mod installed, made or loaded since shows without a click. */
async function rescan($: EngineInterface, opts: Opts): Promise<void> {
  await scanDisk($, opts.modsDir)
  await refreshLoaded($)
}

/** A pick in the Select or on a chip: counted, so the Select draws its placeholder again, then acted on. */
async function pickMod($: EngineInterface, opts: Opts, name: string): Promise<void> {
  await guard(async () => {
    await update($, ui, value => ({ ...uiOf(value), picks: uiOf(value).picks + 1 }))
    await toggleMod($, opts, name)
  })
}

/** The dock pane opened, or closed when it is open: what the footer button does. */
async function toggleDock($: EngineInterface): Promise<void> {
  if (!(await read($, panes)).includes(DOCK_PANE)) {
    await showDock($)

    return
  }
  try {
    await $.ui.close({ id: DOCK_PANE })
    await update($, panes, list => list.filter(id => id !== DOCK_PANE))
  } catch {
    $.ui.toast('The dock pane would not close')
  }
}

/** One click on a mod: open its window, or close it when it is open. A mod that is not loaded gets a note and nothing else. */
async function toggleMod($: EngineInterface, opts: Opts, name: string): Promise<void> {
  const row = (await rowsOf($, opts.hidden)).find(one => one.name === name)
  if (row === undefined) return
  if (row.status === 'absent') $.ui.toast(notSeenNote(row))
  else if (row.status === 'idle') $.ui.toast(unloadedNote(row))
  else await flipWindow($, row)
}

export const register: Register = (on, options) => {
  const opts: Opts = {
    hidden: hiddenNames(options.hidden),
    modsDir: typeof options.modsDir === 'string' ? options.modsDir : '',
  }
  let pending: { cancel: () => void } | undefined
  let ticking: { cancel: () => void } | undefined

  on('session.start', async ($, e, next) => {
    await guard(() =>
      $.command.register({
        name: 'dock',
        description: 'Show every mod with its status, and open or close its window',
        argumentHint: '[refresh]',
      }),
    )
    // Other mods register their commands in their own session.start, so read the list again a moment later.
    $.clock.after(100, () => void guard(() => scanDisk($, opts.modsDir)))
    $.clock.after(1500, () => void guard(() => refreshLoaded($)))
    // A mod installed or made later, in this session or another, shows up on the next pass. One timer at a time: a session
    // that starts again in this environment stops the timer of the start before.
    ticking?.cancel()
    ticking = $.clock.every(RESCAN_MS, () => void guard(() => rescan($, opts)))

    return next(e)
  })

  // A mod that loads later (a hot reload, a /reload-plugins, a new mod in this session) registers its command after the dock started.
  on('command.register', async ($, e, next) => {
    const done = await next(e)
    pending?.cancel()
    pending = $.clock.after(400, () => void guard(() => rescan($, opts)))

    return done
  })

  // Every pane open and close in the session passes here, so the chips show a window the person opened or closed by hand.
  on('ui.open', async ($, e, next) => {
    const opened = await next(e)
    await guard(() => update($, panes, list => (list.includes(e.id) ? list : [...list, e.id])))

    return opened
  })

  on('ui.close', async ($, e, next) => {
    const closed = await next(e)
    await guard(() => update($, panes, list => list.filter(id => id !== e.id)))

    return closed
  })

  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') await guard(() => update($, panes, () => []))

    return next(e)
  })

  on('command.run', { command: 'dock' }, async ($, e) => {
    const word = e.args.trim()
    if (word !== '' && word !== 'refresh') {
      return { text: 'Usage: /dock opens the list of mods. /dock refresh reads the folders and the command list again.' }
    }
    await guard(() => rescan($, opts))
    const summary = summaryOf(await rowsOf($, opts.hidden), true)
    if (word === 'refresh') return { text: `Mod dock refreshed: ${summary}.` }
    const isPlaced = await guard(() => showDock($))

    return { text: isPlaced === false ? `Mod dock is waiting for room: ${summary}.` : `Mod dock opened: ${summary}.` }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    // The mobile table has no Select; the band is raised on the terminal and the desktop only.
    if (e.props.hasSurvey || e.surface === 'mobile') return next(e)
    const rows = await rowsOf($, opts.hidden)
    if (othersOf(rows).length === 0) return next(e)
    const { isExpanded } = await uiNow($)
    const { Box, Text, Button, Select } = $.ui.resolve(e)
    // The band is one row to a plugin and this is the dock's: keep what a hook beneath put in the row and draw ours under it.
    const below = await next(e)

    return (
      <Box flexDirection="column">
        {below}
        {Band({ Box, Text, Button, Select }, rows, isExpanded, e.props.bodyColumns, {
          // Each handler returns its promise, so the engine waits for it and the open counts as the person's own.
          onPick: name => pickMod($, opts, name),
          onChips: () => update($, ui, value => ({ ...uiOf(value), isExpanded: !uiOf(value).isExpanded })),
          onRefresh: () => guard(() => rescan($, opts)),
          onDetails: () => guard(() => showDock($)),
        })}
      </Box>
    )
  })

  // The footer button: the dock stays one click away when the band is collapsed or another mod takes its row out.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const rows = await rowsOf($, opts.hidden)
    const below = await next(e)
    if (othersOf(rows).length === 0) return below
    const { Box, Button } = $.ui.resolve(e)

    return Footer({ Box, Button }, below, footerLabel(rows), () => toggleDock($))
  })

  on('ui.render', { component: 'Pane', requestId: 'dock' }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    // The mobile table has no Select, so the pane draws without one there.
    const Select = e.surface === 'mobile' ? undefined : $.ui.resolve(e).Select
    const rows = await rowsOf($, opts.hidden)
    const { focus } = await uiNow($)

    return Panel(
      { Box, Text, Button, Select },
      { rows, scan: await read($, scan), focus, columns: e.props.bodyColumns },
      {
        onRefresh: () => guard(() => rescan($, opts)),
        onToggle: name => guard(() => toggleMod($, opts, name)),
        onPick: name => pickMod($, opts, name),
      },
    )
  })
}
