# claude-code-mods

Mods for [Claude Code](https://claude.com/claude-code): plugins with function hooks that add panes, bands above the prompt, toasts, slash commands and subagent tooling. Each folder is one plugin.

## Install

In Claude Code:

```
/plugin marketplace add pk-cr/claude-code-mods
/plugin install <mod>@claude-code-mods
```

Then run `/reload-plugins`. A session that already runs an older version of a mod keeps it until the process restarts, so restart the app after an update.

## Mods

| Mod | What it does |
| --- | --- |
| [`agent-radar`](agent-radar/) | Pixel-art studio view of your subagents, a cross-session tracker, and a router that picks model and effort for a subagent call that names none. |
| [`clawd`](clawd/) | Pixel mascot in the band above the prompt. Scenes follow the session: working by tool, waiting on you, delegating, a cheer or a facepalm on a test run, a party when a turn ends, asleep when nothing happens. Optional sounds. |
| [`context-keeper`](context-keeper/) | Toasts at 60% and 75% of the compaction point. `/keeper` shows status. |
| [`conversation-atlas-plus`](conversation-atlas-plus/) | Live map of the session and your other sessions. A rebuild of Conversation Atlas (MIT, by Neel). |
| [`delegate`](delegate/) | Consistent subagent deployment: policy, nudge, check on each Agent call, caps, warn-only budgets and `/delegate score` with a rank and a streak. |
| [`gauntlet`](gauntlet/) | `/gauntlet`: fresh sub-agents compete on one task, attack and defend, and a blind judge picks one answer. Built from arena-skill (MIT, Jake Schincariol). |
| [`mod-dock`](mod-dock/) | A dock above the prompt that lists your installed mods, marks the loaded ones and opens each mod's window. |
| [`session-pulse`](session-pulse/) | A board (`/pulse`) of every session on this machine with a status mark per session, a one-line band, and an optional pin while waiting. |
| [`usage-meter`](usage-meter/) | Meter for tokens, cost, context and rate limits, with a band, a pane and toasts. |

![The agent-radar studio crew, and the gladiators who take their desks while /gauntlet runs](docs/cast.png)

`agent-radar-art/` holds the Python sources for agent-radar's pixel characters, and `icons/make_icons.py` draws each mod's listing icon. Neither is a plugin.

## Develop

1. Validate: `"$CLAUDE_CODE_EXECPATH" plugin validate <mod>`
2. Test: `"$CLAUDE_CODE_EXECPATH" plugin test <mod>` (takes a folder, not a file). `gauntlet` is a Python skill: `python3 -m pytest gauntlet/tests -q`.
3. Bump `version` in `<mod>/.claude-plugin/plugin.json` after every change, so `/plugin update` picks it up.

Each `tsconfig.json` extends `.claude-plugin/types/tsconfig.json`. That folder is not in the repository: Claude Code writes it, with the API's type declarations, when it loads the mod from a folder (`claude --plugin-dir <mod>`). After that, `tsc -p <mod>` type-checks it.

`.github/workflows/check.yml` runs all of this on every pull request, with the Claude Code version pinned.

The tests are written against the build they were last run on. A newer Claude Code can change what the test kit does (on 2.1.333 the band above the prompt is one row per plugin, which several tests had to follow), so a failing test after an update may be the test and not the mod.

Use the Claude Code binary at `$CLAUDE_CODE_EXECPATH`. An older `claude` on `PATH` may not know function hooks.

## Privacy

No mod sends session content anywhere except through Claude Code's own Anthropic client: `conversation-atlas-plus` sends a short digest to Haiku after each answer (its `summaries` option turns that off), and its Ask Claude and Background buttons reach the model when you press them. No other mod's code calls a model or the network; `gauntlet` runs its sub-agents through Claude Code itself. `plugin validate` prints each mod's `calls:` line, and `conversation-atlas-plus` carries an egress test.

What is kept on disk:

| Mod | Where | What |
| --- | --- | --- |
| `agent-radar` | `~/.claude/agent-radar/live/`, and the plugin store | One status file per running session: labels, status, model, times, tokens, tool names with a description or program name, edited file names. No command line, prompt, thinking or answer. Removed when the session ends; a session with a `/radar name` leaves a small stub holding the name, swept after a day. The store keeps counts, router settings and view settings. |
| `session-pulse` | `~/.claude/session-pulse/live/`, and the plugin store | One status file per running session: its id, the project folder's name, the session title (which the app derives from the conversation), status words and times. Removed when the session ends; a session with a `/pulse name` leaves a small stub holding the name, swept after a day. The store keeps the pin choice. |
| `conversation-atlas-plus` | the plugin store | The map of the last 10 sessions: 300-character prompt excerpts, the first line of replies, the head of shell commands and file paths. |
| `delegate` | the plugin store | Counts per session, for `/delegate score`. |
| `gauntlet` | `.gauntlet/` in the project, and `~/.claude/gauntlet-log/` | The run's files, and one metadata line per run with no solution text. |
| `clawd`, `context-keeper`, `mod-dock`, `usage-meter` | nothing | |

`clawd` and `agent-radar` can play short sounds (off by default). The clips are files in the mod; nothing is fetched.

## License

MIT, see [LICENSE](LICENSE). `conversation-atlas-plus` and `gauntlet` carry the notices of the MIT projects they build on.
