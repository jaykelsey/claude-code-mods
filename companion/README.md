# companion

A pixel companion that shows what Claude is doing right now, in plain words. It sits at a desk: when Claude thinks, it thinks, and a thought bubble shows Claude's own thinking as it streams. When Claude writes Python or JavaScript, it types and its monitor shows the language. When Claude queries Snowflake or BigQuery, the database's mark hangs above the monitor.

Every session gets one, with or without subagents. It runs in the terminal, the desktop app and VS Code.

![The companion's scenes](docs/scenes.png)

## Install

```
/plugin install companion --marketplace jaykelsey/claude-code-mods
```

That line works on Claude Code 2.1.275 or later. On an older version:

```
/plugin marketplace add jaykelsey/claude-code-mods
/plugin install companion@claude-code-mods
```

Then run `/reload-plugins`.

## What it shows

| Claude is | The companion shows | Sentence |
| --- | --- | --- |
| Thinking | eyes up, a thought rising, and the thought bubble | `Thinking` |
| Thinking after three or more reads or searches in a row, or after a script or query returned | glasses on, a chart on the monitor | `Analyzing what it found`, `Analyzing the results` |
| Writing or editing a file | typing, the language on the monitor (`Py`, `JS`, `TS`, `SQL`, `>_`, `</>`) | `Writing Python: report.py` |
| Writing a script that imports a Snowflake or BigQuery client | typing, the language and the database | `Writing Python for Snowflake: load.py` |
| Running SQL through `snowsql`, `snow sql`, `bq`, another database client, or a database's MCP server | typing, `SQL` and the database | `Running SQL on BigQuery: bq query` |
| Running a script or a command | typing, `>_` or the script's language | `Running Python: report.py` |
| Reading, searching, browsing | reading, a magnifier, a globe | `Reading plan.md`, `Searching the project` |
| Writing the answer | talking, a speech mark on the monitor | `Writing the answer` |
| Starting subagents | pointing, a tree on the monitor | `Delegating to 2 helpers` |
| Waiting for you (a permission ask open 1.5 s or more, a question, a plan) | a wave and a `?` | `Waiting for your OK (running a command: rm)` |
| Finished | arms up, a tick, for 8 s | `Done` |
| Stopped by an error or a refusal | a wince and a `!`, for 8 s | `Something went wrong` |
| Between turns, with a background command, monitor or workflow still running | the running face | `Build the weekly sales pipeline · about 25m left` |
| Between turns | resting | `Ready when you are` |

A background job is a `Bash` or `PowerShell` call that comes back with a `backgroundTaskId` (and does not end with the final response), a `Monitor`, or a `Workflow` whose result is `async_launched` or `remote_launched`. The name is the description Claude wrote, cut to 40 characters. A command that finishes in the foreground never appears, and a subagent's own command is still ignored: helpers stay on `Delegating`, and [agent-radar](../agent-radar/) draws each one.

The latest update replaces the one before it. A workflow agent starting sets it to that agent's short description, with `step N`. A notification for the task that is not `completed`, `failed` or `killed` sets it to the row's first line. A shell that only prints, and never notifies, has no update: the companion does not read its output file.

There is no finish time on the tool result. When a job starts, and `estimate` is `on`, the companion asks Haiku once how many minutes are left. Until the reply the line is `estimating…`. After it, the minutes count down (`about 25m left`, then `about 15m left`). At zero, with the job still going, `past the estimate`. If Haiku is blocked or the call fails, the line stays `no estimate`. No larger model is asked, and the question is not asked again. A kill deadline on the call, when it had one, is separate: `stops by 30m`. Elapsed time stays too (`running 14m`).

## Each session's own companion

The companion's hair, hoodie, headphones and skin are picked from the session id, so each session has its own: 1,536 looks, and the same session always gets the same one, on every surface and after a resume. The pose, the room and the monitor are the same for everyone. Two sessions can land on the same look; with a handful open it is unlikely.

[session-pulse](../session-pulse/) draws the same head beside each session on its board, from the same id, so the avatar you see there is the companion you see in that session. `hooks/look.ts` is the one place the colours come from, and session-pulse carries a copy of it.

The language comes from the file's extension or the program's name. The database comes from the client program (`snowsql`, `bq`, `psql`), the client library a script imports (`snowflake.connector`, `google.cloud.bigquery`, `snowflake-sdk`, `@google-cloud/bigquery`), or the MCP server's name. A database other than Snowflake and BigQuery gets a plain drum.

Subagents' turns and tool calls never change the scene: the companion is the main session. It shows `Delegating` while helpers run and the main session does nothing else. [agent-radar](../agent-radar/) draws each subagent.

## Where it shows

- **A row above the prompt.** The face, the sentence and a `Companion` button. It adds one row and keeps every other mod's rows. While the main session is idle and a job is running, the sentence names the job instead of `Ready when you are`. Two or more: `2 running · weekly sales, nightly load`. While the session is busy, its sentence stays and a second line names the job, or says `2 still running`.
- **The pane.** `/companion` or the button opens it. The picture, the thought bubble, the sentence and what is on the screen (`On screen: Python · Snowflake`). Under that, one block per running job, oldest first, at most 8, then `and N more`. A block is the name, the latest update, `running 14m`, `about 25m left`, Haiku's one sentence, and `stops by 30m` when the call had a kill deadline. The list is absent when nothing is running. The pane opens when an interactive session starts unless `openAtStart` is `off`.

On the desktop app and VS Code the picture is an SVG with two frames, so the companion types and blinks without the pane redrawing. In the terminal the picture is half-block characters and stands still, and the row's face is five ASCII characters such as `(-_-)`. With reduced motion set, the SVG stands still too.

## Commands

| Command | What it does |
| --- | --- |
| `/companion` | Opens the pane. |
| `/companion hide` | Hides the thinking in the bubble for the rest of the session. The pane's `Hide thoughts` button does the same. |
| `/companion show` | Shows it again. |

## Options

| Option | Values | What it does |
| --- | --- | --- |
| `thoughts` | `show` (default), `hide` | `hide`: the bubble says only that Claude is thinking and for how long. Use it when you share your screen. Any value other than `show` hides the thinking, so a mistyped value never puts it on screen. |
| `estimate` | `on` (default). Any other value does not ask. | When a background job starts, ask Haiku once how many minutes are left. A mistyped value never sends the question. |
| `openAtStart` | `on` (default), `off` | `off`: only the row shows until you open the pane. |

## Privacy

The companion reads two things in memory, as they pass: the model's stream for the main session (thinking text, and whether it is writing a tool call or the answer) and each tool call's input (to find a file's extension, a program's name or a client library's import).

It keeps four things in the session's state, and only while they are current:

- the activity and its sentence. A sentence can hold a file's base name, a program's name and first word, an MCP server's and tool's name, a web host or a subagent's short description, each cut to 40 characters. It never holds a whole command line, a file's contents or a query's text.
- the badge names (`python`, `snowflake`).
- the last lines of thinking, at most 1,200 characters. It is cleared when the turn ends or is aborted, when the session ends and when you hide thoughts. With `thoughts` set to anything but `show` it is never written.
- the running jobs: the name, the latest update, when it started, a kill deadline if the call had one, and Haiku's answer (the minutes, the one sentence, and when it was answered). Not the command, the script, the output or a workflow's run id. A reload clears the list and does not ask again. `session.end` clears it too.

Once per job, when `estimate` is `on`, it calls `$.model.complete` on Haiku (`effort: low`, at most 200 tokens, an 8 second limit). The prompt is the job's name plus the command with a leading `KEY=value` left out and cut to 400 characters, or a workflow's name and summary. Not the script, not the output, not the transcript. The call does not hold up the tool that started the job. It counts toward the session's `/cost` as `plugin_model_complete`. A failure leaves `no estimate`. No second try, and no other model.

It reads and writes no file, uses no store and starts no process. Its engine calls are `$.clock.after`, `$.clock.now`, `$.command.register`, `$.model.complete`, `$.session.id`, `$.state.get`, `$.state.set`, `$.ui.open` and `$.ui.resolve`. The session id is hashed once at a start to pick the companion's colours and is kept nowhere. `hooks/privacy.test.ts` drives a whole session and fails if the mod makes any other call. A session with no background job makes no model call.

A subagent's stream is passed through unread.

## Design rules

- The band hook calls `next(e)` and adds its row under the result. It never draws in place of another mod.
- A scene change redraws the row, so two activities of one turn change at most every 1.5 s. A tool call stays on screen 1.5 s even when it returns at once.
- One timer at most is armed, for the next moment the scene can change. While a job runs it also wakes at least every 30 seconds, so the age and the time left move. A second `session.start` and `session.end` cancel it.
- The thought bubble is written at most every 500 ms while thinking streams.
- A scene keeps the same SVG string, so a redraw that keeps the scene keeps its image and its place in the animation.

## Art

The character, its poses and the marks are drawn for this mod in `hooks/sprites.ts`, as pixel grids. The language tiles are two or three letters on a colour. The Snowflake mark is a six-armed crystal, the BigQuery mark a lens over columns. None is a vendor's logo.

`art/render.ts` draws `.claude-plugin/icon.png` and `docs/scenes.png` from the same grids:

```bash
npx tsx companion/art/render.ts
```

## Files

- `hooks/activity.ts`: what the session is doing, from the tool calls and the stream (pure)
- `hooks/sprites.ts`: the character, the monitor's glyphs and the database marks (data)
- `hooks/pixels.ts`: canvas, terminal cells and SVG paths, copied from agent-radar. A fix belongs in both.
- `hooks/draw.ts`: the scene as SVG and as terminal cells, the pane's layout and the bubble's words (pure)
- `hooks/register.tsx`: the hooks
- `hooks/testkit.ts`: a stand-in engine and a hand clock for the tests
- `hooks/look.ts`: the colours a session's companion wears, from its id (pure). session-pulse has a copy. A change belongs in both.
- `hooks/*.test.ts`: 165 tests

## Check

```bash
"$CLAUDE_CODE_EXECPATH" plugin validate companion --strict
"$CLAUDE_CODE_EXECPATH" plugin test companion
```

The tests use their own clock (`handClock` in `hooks/testkit.ts`) and not the kit's `mock.clock()`: the kit's `advance()` waits for the engine to go quiet, which never happens between two chunks of an open `turn.step` stream.

## What has been checked, and what has not

The tests drive the hooks with a stand-in engine.

The mod has also run inside Claude Code 2.1.334 in a terminal, against a scripted stand-in for the model on localhost. That run showed the row, the pane opening at start, the thought bubble filling as thinking streamed, `Thinking · 3s` when no thinking text came, `Writing Python for Snowflake`, `Running SQL on BigQuery`, `Analyzing the results`, the wait on a permission ask, `Done`, `/companion hide` and a hot reload.

The kit answers `$.model.complete` itself, so the tests do not call Haiku. They cover a backgrounded build staying on screen after the turn goes idle, a workflow step replacing the update, the question going to Haiku at low effort with the clipped command and not a planted output secret, a 25 minute reply counting down, a failed call leaving `no estimate` with no larger model tried, and `estimate` set to anything but `on` sending no call.

Not yet checked, because each needs a signed-in session:

- that a real model's thinking text reaches `turn.step` for your model and settings. When it does not, you get the `Thinking · 3s` bubble.
- the pane on the desktop app and in VS Code. Its SVG has only been looked at in a browser.
- a real pipeline's notification, its workflow steps and Haiku's sentence. The tests drive those with the stand-in engine.
