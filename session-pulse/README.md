# session-pulse

A board of all your sessions with a status mark for each (needs you, working, ready, failed, idle, offline), and a one-line band above the prompt that names the session that has waited longest.

## Commands

- `/pulse` opens the board. `/pulse next` names the session to look at. `/pulse name <label>` renames this session. `/pulse pin on|off|test` controls optional sidebar pinning while a session waits.

`/pulse next` answers you alone: its line names another session from that session's file, so it is shown and never sent to the model. With `/pulse pin on` a session pins only itself, and never where the session would ask you before that tool runs.

## On disk

Each session keeps one small status file, `~/.claude/session-pulse/live/<session id>.json`, and every other session on the machine reads it. Pulse writes nothing outside that folder and sends nothing out.

The file holds:

- the session id and the name of the project folder;
- the name the board shows: the app's title for the session, which the app derives from your conversation, or the label you set with `/pulse name` (the label is stored as well);
- the state and its status words, which carry the name of the tool that runs or waits for approval (`Running Bash`, `Approve Bash`) or the MCP server that asks for input;
- times: the last beat, when the state began, how often it beats.

The text of prompts, thinking and answers is not written. The title can still say what a conversation is about, and any program that runs as you can read the folder.

A session removes its file when it ends, and the file of the id it had before a `/clear` or a resume. A session you named leaves its file instead, marked closed so no board shows it; the name is read back when that session starts again within a day (`claude --resume`). Files not written for a day (a crash, a closed named session) are removed by whichever session looks next. A file that stops beating shows as offline after about 20 seconds.

Your `/pulse pin on|off` choice is kept in the mod's own store in the Claude Code configuration directory; each session reads it when it starts.

## Install

```
/plugin marketplace add pk-cr/claude-code-mods
/plugin install session-pulse@claude-code-mods
```

Then run `/reload-plugins`.

## Test

```
"$CLAUDE_CODE_EXECPATH" plugin validate session-pulse
"$CLAUDE_CODE_EXECPATH" plugin test session-pulse
```
