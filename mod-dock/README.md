# mod-dock

A one-line dock above the prompt that lists your mods, marks which are loaded in this session, and opens or closes each mod's window with one click. A mod is a plugin with a hooks module; plugins that only add skills or commands are not listed.

## Install

```
/plugin marketplace add pk-cr/claude-code-mods
/plugin install mod-dock@claude-code-mods
```

Then run `/reload-plugins`.

## What you see

- The band: `Mods`, a count such as `4 mods · 3 active · 1 not loaded`, and a picker over every mod. `chips` shows one button per mod.
- `/dock` and the `Mods 3/4` button in the prompt footer open the same list as a pane, with each mod's version, folder and the reason for its status. They stay within reach when the band is collapsed or another mod hides it.
- `●` loaded: a pick opens the mod's window, or closes it when it is open. A mod with no window the dock knows shows its details in the pane.
- `○` not loaded: a pick opens nothing and says which step loads the mod:
  - installed: `/reload-plugins`
  - turned off: turn it on in `/plugin`, then `/reload-plugins`
  - in a marketplace you added from a folder, not installed: `/plugin install <mod>@<marketplace>`
  - only in a folder (beside the dock, or a dev-mods folder): start Claude Code with `--plugin-dir` and that folder
- `!` in this session's own mods folder but not seen loaded.

The dock never installs, loads or copies a mod.

## Where it looks

- The installed-plugin registry in Claude Code's own folder: `~/.claude/plugins`, or `plugins` under `CLAUDE_CONFIG_DIR` when that is set. On Windows the home folder is `USERPROFILE`.
- `dev-mods` in the same folder, where Claude Code keeps mods written in a session. It is fine for this folder not to exist.
- The folder the dock itself sits in, when you run it from a folder of mods rather than from an install.

What is loaded comes from the engine's own plugin list, and from the slash-command list where the host serves no plugin list. In that case a mod with no slash command cannot be seen loaded.

## Options

- **Hidden mods**: names to leave out of the list, separated by commas.
- **Mods folder**: leave empty. Set it only if the dock cannot find Claude Code's folder: name a dev-mods folder, and installed plugins are read from the `plugins` folder beside it.

## Privacy

It reads plugin manifests and `hooks.json` files, the two registry files, the engine's plugin list, the slash-command list, and three environment variables (`CLAUDE_CONFIG_DIR`, `HOME`, `USERPROFILE`). It writes nothing and sends nothing out.

## Test

```
"$CLAUDE_CODE_EXECPATH" plugin validate mod-dock
"$CLAUDE_CODE_EXECPATH" plugin test mod-dock
```
