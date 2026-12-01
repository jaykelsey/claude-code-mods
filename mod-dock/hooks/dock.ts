// The dock's logic, all pure: it turns manifests, the engine's plugin list, the
// slash-command list and the pane ids seen open into rows, status words and
// labels, and works out which folders to read. Nothing here touches `$`, so
// the tests read it directly.

import type { CommandInfo } from 'claude-code'

import type { DiskMod, DockUi, LoadedMod, Scan } from '../types'

export const SELF = 'mod-dock'
export const DOCK_PANE = 'dock'
export const DOCK_TITLE = 'Mod dock'
export const DOCK_COMMAND = 'dock'

/** The Select's value while nothing is picked. A mod name never has an `@`. */
export const PLACEHOLDER = '@pick'

const SELF_NOTE = 'A dock above the prompt that lists your mods, shows which are loaded in this session, and opens or closes their windows.'

/** The pane a mod's window is, as `$.ui.open` names it, and the tab title that mod gives it. */
export type Window = { pane: string; title: string }

/** Mods whose pane id the dock knows. Any other loaded mod opens the dock's own detail view. */
const KNOWN = new Map<string, Window>([
  ['agent-radar', { pane: 'agents', title: 'Subagents' }],
  ['usage-meter', { pane: 'meter', title: 'Usage' }],
  ['conversation-atlas', { pane: 'atlas', title: 'Atlas' }],
  ['conversation-atlas-plus', { pane: 'atlas', title: 'Atlas' }],
])

export const windowOf = (name: string): Window | undefined =>
  name === SELF ? { pane: DOCK_PANE, title: DOCK_TITLE } : KNOWN.get(name)

/**
 * `loaded` means the engine shows the plugin, `idle` that it exists on disk only (installed, in a marketplace folder, beside
 * the dock or in a dev-mods folder), `absent` that its folder is loaded but the mod was not seen.
 */
export type Status = 'loaded' | 'idle' | 'absent'

export const GLYPH: Record<Status, string> = { loaded: '●', idle: '○', absent: '!' }

export type Row = {
  name: string
  version: string
  description: string
  path: string
  copies: number
  status: Status
  glyph: string
  /** One plain sentence on why the mod has this status. */
  reason: string
  window: Window | undefined
  /** The slash command that opens the mod, empty when none is known. */
  command: string
  isOpen: boolean
  isSelf: boolean
  /** True when the path and version shown are the installed copy's. */
  isInstalled: boolean
  /** True when the path shown is in a marketplace that is a folder on disk and the mod is not installed. */
  isMarket: boolean
  /** The marketplace the copy shown belongs to, as `/plugin install` names it after the `@`; empty when none is known. */
  market: string
  /** True when the mod was found only in the folder the dock itself sits in: not installed and in no marketplace. */
  isBeside: boolean
  /** True when the engine lists the plugin as turned off. */
  isOff: boolean
  /** True when the engine lists the plugin as on with an error. */
  hasError: boolean
}

export const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`

export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()

  return flat.length <= max ? flat : `${flat.slice(0, Math.max(0, max - 1)).trimEnd()}…`
}

/** How often the dock reads the folders again, so a mod installed or made since shows without a click. */
export const RESCAN_MS = 60_000

/** Whether a rescan found the same mods: the dock writes state only when it did not, so an idle band never redraws. */
export const sameDisk = (a: readonly DiskMod[] | undefined, b: readonly DiskMod[]): boolean => JSON.stringify(a) === JSON.stringify(b)

/** Whether a rescan looked at the same places with the same outcome. The first scan (`at` 0) always counts as new. */
export const sameScan = (old: Scan | undefined, now: Scan): boolean =>
  old !== undefined &&
  old.at !== 0 &&
  old.devMods === now.devMods &&
  old.plugins === now.plugins &&
  old.sessionDir === now.sessionDir &&
  old.error === now.error

/**
 * The stored UI value with every field filled. A hot reload keeps `$.state` as the older version wrote it, so a field added
 * since is missing from the stored value, and every read of it goes through here.
 */
export function uiOf(stored: Partial<DockUi> | undefined): DockUi {
  return {
    isExpanded: stored?.isExpanded === true,
    focus: typeof stored?.focus === 'string' ? stored.focus : '',
    picks: typeof stored?.picks === 'number' ? stored.picks : 0,
  }
}

// ---------------------------------------------------------------------------
// Reading mods from disk

export type Manifest = { name: string; version: string; description: string }

/** The three manifest fields the dock keeps, or undefined when the text is no plugin manifest. */
export function parseManifest(text: string): Manifest | undefined {
  try {
    const data: unknown = JSON.parse(text)
    if (typeof data !== 'object' || data === null) return undefined
    const fields = data as Record<string, unknown>
    if (typeof fields.name !== 'string' || fields.name === '') return undefined

    return {
      name: fields.name,
      version: typeof fields.version === 'string' ? fields.version : '',
      description: typeof fields.description === 'string' ? clip(fields.description, 240) : '',
    }
  } catch {
    return undefined
  }
}

/**
 * One copy of a mod as the scan found it. `market` is the marketplace it belongs to, when the registry says; `isBeside` marks a
 * copy found in the folder the dock itself sits in.
 */
export type Found = Manifest & {
  path: string
  isSession: boolean
  isInstalled?: boolean
  isMarket?: boolean
  market?: string
  isBeside?: boolean
}

/** One installed plugin, as the engine's registry lists it: `name@marketplace` and the folder it keeps a copy in. */
export type Installed = { name: string; market: string; installPath: string }

/** The engine's plugins folder, next to the mods folder: `~/.claude/plugins` for `~/.claude/dev-mods`. Empty when no mods folder is known. */
export const pluginsDirOf = (devMods: string): string => (devMods === '' ? '' : joinPath(parentOf(devMods), 'plugins'))

function jsonObject(text: string | undefined): Record<string, unknown> | undefined {
  if (text === undefined) return undefined
  try {
    const data: unknown = JSON.parse(text)

    return typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

/** The installed plugins from `installed_plugins.json`: the first record of each `name@marketplace` that names a folder. */
export function parseInstalled(text: string | undefined): Installed[] {
  const plugins = jsonObject(text)?.plugins
  if (typeof plugins !== 'object' || plugins === null) return []
  const out: Installed[] = []
  for (const [key, records] of Object.entries(plugins)) {
    const at = key.lastIndexOf('@')
    const first: unknown = Array.isArray(records) ? records[0] : undefined
    const installPath = typeof first === 'object' && first !== null ? (first as Record<string, unknown>).installPath : undefined
    if (at <= 0 || typeof installPath !== 'string' || installPath === '') continue
    const name = key.slice(0, at)
    const market = key.slice(at + 1)
    if (isSafeName(name) && isSafeName(market)) out.push({ name, market, installPath })
  }

  return out
}

/**
 * The folder of each marketplace that is a folder on disk, by the marketplace's name, from `known_marketplaces.json`. The engine
 * reads such a plugin in place there. A marketplace fetched from a repository is left out: its other mods are `/plugin`'s to show.
 */
export function parseMarkets(text: string | undefined): Map<string, string> {
  const out = new Map<string, string>()
  for (const [market, record] of Object.entries(jsonObject(text) ?? {})) {
    const fields = typeof record === 'object' && record !== null ? (record as Record<string, unknown>) : {}
    const source = typeof fields.source === 'object' && fields.source !== null ? (fields.source as Record<string, unknown>) : {}
    if (source.source === 'directory' && typeof fields.installLocation === 'string' && fields.installLocation !== '') {
      out.set(market, fields.installLocation)
    }
  }

  return out
}

/** Whether a `hooks/hooks.json` names a hooks module: only those plugins are mods. */
export const hasModules = (text: string | undefined): boolean => /"modules"\s*:\s*\[\s*"/.test(text ?? '')

/** Where to read an installed mod: its marketplace folder when that is a folder (the engine reads it in place), else its install copy. */
export const installedPlaces = (one: Installed, markets: ReadonlyMap<string, string>): string[] => {
  const place = markets.get(one.market)

  return place === undefined ? [one.installPath] : [joinPath(place, one.name), one.installPath]
}

// ---------------------------------------------------------------------------
// Paths, as either system writes them

/** The separator a path is written with: a backslash only for a Windows path that has no slash in it. */
const sepOf = (path: string): string => (path.includes('\\') && !path.includes('/') ? '\\' : '/')

const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/'), path.lastIndexOf('\\')))

const trimSlash = (path: string): string => path.replace(/[\\/]+$/, '')

/** A folder and the names under it, joined the way the folder is written, so a Windows path keeps its backslashes. */
export const joinPath = (dir: string, ...names: string[]): string => [trimSlash(dir), ...names].join(sepOf(dir))

const isWindowsPath = (path: string): boolean => /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\')

/** Whether two paths name one folder: a trailing separator aside, and on Windows whichever slash and letter case they use. */
const samePath = (a: string, b: string): boolean => {
  const plain = (path: string): string => (isWindowsPath(path) ? trimSlash(path).replace(/\\/g, '/').toLowerCase() : trimSlash(path))

  return plain(a) === plain(b)
}

// ---------------------------------------------------------------------------
// Where to look

/**
 * What the environment says about where Claude Code keeps its files: `CLAUDE_CONFIG_DIR`, `HOME` and `USERPROFILE`. A variable
 * that is unset, or that the session may not read, is undefined.
 */
export type Env = { configDir?: string | undefined; home?: string | undefined; profile?: string | undefined }

/**
 * The home folder as Claude Code itself finds it: `USERPROFILE` on Windows, where a shell may point `HOME` at a folder of its
 * own, and `HOME` everywhere else. The dock's own path shows which system this is. Empty when the environment names neither.
 */
export function homeOf(root: string, env: Env): string {
  const order = isWindowsPath(root) ? [env.profile, env.home] : [env.home, env.profile]

  return order.map(one => one?.trim() ?? '').find(one => one !== '') ?? ''
}

/** The dock's own path when it sits in Claude Code's folder: in a session's dev-mods folder, or in the plugin cache an install copies to. */
const OWN_CLAUDE = /^(.*?)[\\/](?:dev-mods[\\/][^\\/]+[\\/][^\\/]+|plugins[\\/]cache[\\/].+)$/

/**
 * Claude Code's own folder, which holds `plugins` and `dev-mods`: `CLAUDE_CONFIG_DIR` when set, else `.claude` in the home
 * folder. Where the environment says neither, the dock's own path does when it sits in that folder, or under `/Users/<name>`
 * or `/home/<name>`. Empty when nothing says.
 */
export function claudeDirOf(root: string, env: Env): string {
  const config = env.configDir?.trim() ?? ''
  if (config !== '') return trimSlash(config)
  const home = homeOf(root, env)
  if (home !== '') return joinPath(home, '.claude')
  const own = OWN_CLAUDE.exec(root)
  if (own !== null) return own[1] ?? ''
  const user = /^(\/(?:Users|home)\/[^/]+)\//.exec(root)

  return user === null ? '' : `${user[1]}/.claude`
}

/** What the manifest gave `modsDir` as its default before 0.5.0, by mistake: settings may still hold it, and it names no folder. */
const OLD_DEFAULT = 'hot-reload-on'

/** The mods folder the person named in the options, or empty when they named none. */
export const namedFolder = (option: string): string => (option.trim() === OLD_DEFAULT ? '' : trimSlash(option.trim()))

/** Where the scan looks. */
export type ScanPlan = {
  /** The dev-mods folder, one sub-folder to a session; empty when none was worked out. */
  devMods: string
  /** The folder that holds the installed-plugin registry and the marketplace list; empty when none was worked out. */
  plugins: string
  /** The sub-folder of `devMods` this session loads; empty unless the dock itself sits in one. */
  sessionId: string
  /** The folder the dock sits in, where its neighbours may be mods; empty in a session folder and in the plugin cache. */
  flat: string
  /** True when the person named the mods folder, so one that cannot be listed is worth a line. */
  isNamed: boolean
}

const DEV_ROOT = /^(.*[\\/]dev-mods)[\\/]([^\\/]+)[\\/][^\\/]+$/
const IN_CACHE = /[\\/]plugins[\\/]cache[\\/]/

/**
 * Works out the scan. A folder the person named is the dev-mods folder, and the plugins folder is the one beside it. Else both
 * are in Claude Code's own folder, found from the environment and the dock's own path.
 */
export function planOf(root: string, override: string, env: Env = {}): ScanPlan {
  const named = namedFolder(override)
  const claude = named === '' ? claudeDirOf(root, env) : ''
  const devMods = named !== '' ? named : claude === '' ? '' : joinPath(claude, 'dev-mods')
  const plugins = named !== '' ? pluginsDirOf(named) : claude === '' ? '' : joinPath(claude, 'plugins')
  const inDev = DEV_ROOT.exec(root)
  // The dock's own session folder is this session's when it lies in the dev-mods folder being listed, or the person named another.
  const sessionId = inDev !== null && (named !== '' || samePath(inDev[1] ?? '', devMods)) ? (inDev[2] ?? '') : ''
  // A session folder is scanned as that session's, and in the plugin cache the dock's neighbours are its own other versions.
  const flat = sessionId !== '' || IN_CACHE.test(root) ? '' : parentOf(root)

  return { devMods, plugins, sessionId, flat, isNamed: named !== '' }
}

/** Orders two dotted versions; a missing or odd part counts as 0. */
export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(part => Number.parseInt(part, 10) || 0)
  const right = b.split('.').map(part => Number.parseInt(part, 10) || 0)
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0)
    if (diff !== 0) return diff
  }

  return 0
}

/**
 * The copy to show: the one in this session's folder, else the installed one (what a session reads), else the one in a
 * marketplace folder (what an install would read), else the highest version, else the later path.
 */
const better = (a: Found, b: Found): Found => {
  if (a.isSession !== b.isSession) return a.isSession ? a : b
  if ((a.isInstalled === true) !== (b.isInstalled === true)) return a.isInstalled === true ? a : b
  if ((a.isMarket === true) !== (b.isMarket === true)) return a.isMarket === true ? a : b
  const byVersion = compareVersions(a.version, b.version)
  if (byVersion !== 0) return byVersion > 0 ? a : b

  return a.path >= b.path ? a : b
}

/** One entry per mod name, however many folders hold a copy of it. */
export function mergeCopies(found: readonly Found[]): DiskMod[] {
  // One folder found twice (as a mods-folder entry and as an installed or marketplace plugin) is one copy that has every flag.
  const byPath = new Map<string, Found>()
  for (const one of found) {
    const seen = byPath.get(one.path)
    byPath.set(
      one.path,
      seen === undefined
        ? one
        : {
            ...seen,
            isSession: seen.isSession || one.isSession,
            isInstalled: seen.isInstalled === true || one.isInstalled === true,
            isMarket: seen.isMarket === true || one.isMarket === true,
            isBeside: seen.isBeside === true || one.isBeside === true,
            ...(seen.market === undefined && one.market !== undefined && { market: one.market }),
          },
    )
  }
  const groups = new Map<string, Found[]>()
  for (const one of byPath.values()) groups.set(one.name, [...(groups.get(one.name) ?? []), one])
  const mods: DiskMod[] = []
  for (const [name, copies] of groups) {
    const best = copies.reduce(better)
    mods.push({
      name,
      version: best.version,
      description: best.description,
      path: best.path,
      copies: copies.length,
      inSession: copies.some(one => one.isSession),
      ...(best.isInstalled === true && { isInstalled: true }),
      ...(best.isMarket === true && { isMarket: true }),
      ...(best.market !== undefined && { market: best.market }),
      ...(best.isBeside === true && { isBeside: true }),
    })
  }

  return mods.sort((a, b) => a.name.localeCompare(b.name))
}

// ---------------------------------------------------------------------------
// Reading what is loaded

/** A plugin's name without a `@inline` or `@marketplace` tail. */
export const baseName = (plugin: string): string => plugin.split('@')[0] ?? plugin

/**
 * One plugin as the engine's own list has it (`engine.plugins` in `$.state`): its name, where it comes from, and whether it is
 * on (`enabled`), turned off (`disabled`) or on with an error (`failed`).
 */
export type EnginePlugin = { name: string; scope: string; state: string }

/** The plugins that own at least one slash command, each with its first command. */
export function loadedFrom(commands: readonly Pick<CommandInfo, 'name' | 'plugin'>[]): LoadedMod[] {
  const first = new Map<string, string>()
  for (const command of commands) {
    if (command.plugin === undefined) continue
    const name = baseName(command.plugin)
    if (!first.has(name)) first.set(name, command.name)
  }

  return [...first].map(([name, command]) => ({ name, command })).sort((a, b) => a.name.localeCompare(b.name))
}

export const sameLoaded = (a: readonly LoadedMod[], b: readonly LoadedMod[]): boolean =>
  a.length === b.length && a.every((one, i) => one.name === b[i]?.name && one.command === b[i]?.command)

/** Names from the `hidden` option: comma separated, trimmed, empties dropped. */
export const hiddenNames = (option: unknown): string[] =>
  typeof option === 'string'
    ? option
        .split(',')
        .map(name => name.trim())
        .filter(name => name !== '')
    : []

// ---------------------------------------------------------------------------
// Rows

export type RowInput = {
  disk: readonly DiskMod[]
  /** The plugins seen on the slash-command list. */
  loaded: readonly LoadedMod[]
  /** The engine's own plugin list, or undefined where the host serves none: then the slash commands alone say what is loaded. */
  plugins?: readonly EnginePlugin[] | undefined
  panes: readonly string[]
  hidden: readonly string[]
  /** The dock's own folder, shown as its path when the scan did not find it. */
  selfRoot: string
}

const ORDER: Record<Status, number> = { loaded: 0, absent: 1, idle: 2 }

/** What to say of a plugin the engine lists as on with an error. */
const FAULT = 'The engine reports an error loading it, which the debug log (claude --debug) names.'

/** How a mod that lies in a plain folder is loaded without an install. */
const PLUGIN_DIR = 'Starting Claude Code with --plugin-dir and its folder loads it for one session.'

/** `engine` is the state the engine's plugin list gives the mod, undefined when the list does not name it. */
function reasonOf(mod: DiskMod, status: Status, command: string, engine: string | undefined): string {
  if (mod.name === SELF) return 'This dock. It is running, so it is loaded.'
  const via = command === '' ? '' : `, seen through /${command}`
  if (status === 'loaded') {
    const copy =
      mod.path === '' || mod.inSession
        ? ''
        : mod.isInstalled === true
          ? "; the path and version are the installed copy's, and a session keeps the module it loaded until /reload-plugins or a restart"
          : '; the path is the newest copy on disk, which may not be the loaded one'

    return `Loaded in this session${via}${copy}.${engine === 'failed' ? ` ${FAULT}` : ''}`
  }
  if (status === 'absent') {
    return 'This session loads its folder, but the mod was not seen: it has no slash command to show it is running, or it failed to load. A failed load is named in the transcript and the debug log; the engine does not tell mods the reason.'
  }
  if (engine === 'disabled') return 'Turned off: the engine lists it as disabled. Turn it on in /plugin, then run /reload-plugins.'
  if (engine === 'failed') return `Not loaded in this session. ${FAULT}`
  if (mod.isInstalled === true) return 'Installed, but not loaded in this session. /reload-plugins loads it.'
  if (mod.isMarket === true) {
    return mod.market === undefined
      ? 'In a marketplace folder but not installed. /plugin installs it from there.'
      : `In the ${mod.market} marketplace but not installed. /plugin install ${mod.name}@${mod.market} installs it.`
  }
  if (mod.isBeside === true) return `In the folder the dock is in, but not installed, so this session does not load it. ${PLUGIN_DIR}`

  return `Only in a dev-mods folder, where Claude Code keeps a mod written in a session, and not loaded in this session. ${PLUGIN_DIR}`
}

/** The rows the band and the pane draw: one per mod, the dock included, hidden mods left out. */
export function buildRows(input: RowInput): Row[] {
  const commands = new Map(input.loaded.map(one => [one.name, one.command]))
  const engine = new Map((input.plugins ?? []).map(one => [baseName(one.name), one.state]))
  // Loaded: the engine lists it as on, or, the one sign there is where the host serves no list, it owns a slash command.
  const isLoaded = (name: string): boolean => commands.has(name) || engine.get(name) === 'enabled'
  const mods = new Map(input.disk.map(one => [one.name, one]))
  if (!mods.has(SELF)) {
    mods.set(SELF, { name: SELF, version: '', description: SELF_NOTE, path: input.selfRoot, copies: 1, inSession: true })
  }
  for (const name of [...commands.keys(), ...engine.keys()]) {
    if (!mods.has(name) && KNOWN.has(name) && isLoaded(name)) {
      mods.set(name, { name, version: '', description: '', path: '', copies: 0, inSession: false })
    }
  }
  const rows: Row[] = []
  for (const mod of mods.values()) {
    if (mod.name !== SELF && input.hidden.includes(mod.name)) continue
    const isSelf = mod.name === SELF
    const command = isSelf ? DOCK_COMMAND : (commands.get(mod.name) ?? '')
    const status: Status = isSelf || isLoaded(mod.name) ? 'loaded' : mod.inSession ? 'absent' : 'idle'
    const state = isSelf ? undefined : engine.get(mod.name)
    const isMarket = mod.isMarket === true && mod.isInstalled !== true
    const window = windowOf(mod.name)
    rows.push({
      name: mod.name,
      version: mod.version,
      description: mod.description,
      path: mod.path,
      copies: mod.copies,
      status,
      glyph: GLYPH[status],
      reason: reasonOf(mod, status, command, state),
      window,
      command,
      isOpen: window !== undefined && input.panes.includes(window.pane),
      isSelf,
      isInstalled: mod.isInstalled === true,
      isMarket,
      market: mod.market ?? '',
      isBeside: mod.isBeside === true && mod.isInstalled !== true && !isMarket,
      isOff: state === 'disabled',
      hasError: state === 'failed',
    })
  }

  return rows.sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.name.localeCompare(b.name))
}

/** The mods other than the dock: the band shows nothing while there are none. */
export const othersOf = (rows: readonly Row[]): Row[] => rows.filter(row => !row.isSelf)

/** `5 mods · 4 active · 1 not loaded`, or `4/5 active` where the band is narrow. */
export function summaryOf(rows: readonly Row[], isWide: boolean): string {
  const active = rows.filter(row => row.status === 'loaded').length
  if (!isWide) return `${active}/${rows.length} active`
  const parts = [plural(rows.length, 'mod'), `${active} active`]
  if (rows.length > active) parts.push(`${rows.length - active} not loaded`)

  return parts.join(' · ')
}

/** The footer button's text: `Mods 4/5`, the mods loaded out of all of them. */
export const footerLabel = (rows: readonly Row[]): string => `Mods ${rows.filter(row => row.status === 'loaded').length}/${rows.length}`

/** The chip's text: status glyph, name, and `· open` after it while its window is open. */
export const chipLabel = (row: Row): string => `${row.glyph} ${row.name}${row.isOpen ? ' · open' : ''}`

/** What a click on this mod will do, in a few words. */
export function actionNote(row: Row): string {
  if (row.status === 'idle') {
    if (row.isOff) return 'turned off'
    if (row.hasError) return 'load error'
    if (row.isInstalled) return 'installed, not loaded here'

    return row.isMarket || row.isBeside ? 'not installed' : 'not loaded here'
  }
  if (row.status === 'absent') return 'not seen here'
  if (row.window === undefined) return 'pick for details'

  return row.isOpen ? 'open, pick to close' : 'pick to open'
}

export const optionLabel = (row: Row): string => `${row.glyph} ${row.name} (${actionNote(row)})`

/** The toast for a click on a mod whose folder is loaded here but which the dock did not see. */
export const notSeenNote = (row: Row): string =>
  `${row.name} is in this session's folder but was not seen loaded: it has no slash command, or it failed to load. The transcript names a failed load.`

/** The toast for a click on a mod that is not loaded here: the step that loads it. The dock itself installs and loads nothing. */
export function unloadedNote(row: Row): string {
  if (row.isOff) return `${row.name} is turned off. Turn it on in /plugin, then run /reload-plugins.`
  if (row.hasError) return `${row.name} is not loaded. ${FAULT}`
  if (row.isInstalled) return `${row.name} is installed but not loaded in this session. Run /reload-plugins.`
  if (row.isMarket) {
    return row.market === ''
      ? `${row.name} is not installed. /plugin installs it from its marketplace.`
      : `${row.name} is not installed. Run /plugin install ${row.name}@${row.market}.`
  }
  const where = row.path === '' ? 'a folder no session loads' : row.path

  return `${row.name} is not installed: it is only in ${where}. To load it for one session, start Claude Code with --plugin-dir and that folder.`
}

/** The status word beside a row in the pane. */
export function statusWord(row: Row): string {
  if (row.status === 'loaded') return row.isOpen ? 'loaded · open' : 'loaded'

  return row.status === 'absent' ? 'not seen' : 'not loaded here'
}

// ---------------------------------------------------------------------------
// Names

/** Where a mod's manifest sits inside its folder, one name to a level. */
export const MANIFEST = ['.claude-plugin', 'plugin.json'] as const

/** Where a plugin's hooks file sits inside its folder: the file that names a hooks module, which makes the plugin a mod. */
export const HOOKS = ['hooks', 'hooks.json'] as const

/** A name from a folder listing or a registry key that is safe to join into a path: no separator, never `.` or `..`. */
export const isSafeName = (name: string): boolean => /^[A-Za-z0-9._@-]+$/.test(name) && name !== '.' && name !== '..'
