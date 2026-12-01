# context-keeper

A toast at 60% and 75% of the compaction point asks you to run /compact at the end of the task while the cache is warm. It reads token counts only. It sends nothing out and stores nothing.

The compaction point is the auto-compact threshold, or the context window when there is no threshold. Each toast shows once. The toasts start again after a clear drop of the context, under 80% of the first level, as after a compaction. A reading that dips just under a level and comes back shows no second toast.

## Commands

- `/keeper` (or `/keeper status`) shows the mode, the context fill and which toasts have shown.
- `/keeper mode off` turns the toasts off for this session. `/keeper mode ask` turns them back on. The setting below is not changed.

## Options

Each option is a row in the config menu.

| Option | Default | What it sets |
| --- | --- | --- |
| `mode` | `ask` | `ask`: the toasts show. `off`: no toast. `/keeper mode` overrides it for one session. |
| `nudgeAtPercent` | 60 | The first toast, in percent of the compaction point. From 1 to 100. |
| `nudgeAgainAtPercent` | 75 | The second and last toast. It is never below the first level. |

The handoff template is not part of this mod. Put it in CLAUDE.md under `# Compact Instructions`: every /compact and auto compaction follows it.

## Install

```
/plugin marketplace add pk-cr/claude-code-mods
/plugin install context-keeper@claude-code-mods
```

Then run `/reload-plugins`.

## Test

```
"$CLAUDE_CODE_EXECPATH" plugin validate context-keeper
"$CLAUDE_CODE_EXECPATH" plugin test context-keeper
```
