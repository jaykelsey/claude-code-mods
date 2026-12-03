# session-pulse

One board for all your Claude Code sessions on this machine. For each session it shows a status mark (needs you, working, ready, failed, idle, offline), what the session is for, and its current step or last result. Any session can open the board, so any session can be the one you watch the others from. `/pulse brief` asks Claude, in that session, for a written briefing on the others.

A one-line band above the prompt counts the other sessions and names the one that has waited longest. It hides when nothing is going on.

## The board

![The board in a terminal, with each session's avatar](docs/board.png)

`/pulse` opens it. Sessions that wait on you come first, then working, failed, ready, idle and offline. Every other session that needs you, works, is ready or failed gets a row. Idle and offline ones fill the board up to 8 rows, and the rest are counted in one line.

```
Sessions   1 needs you · 1 working · 1 ready
● Billing API                     Answer a question   6m
    Goal  Move invoice export to the new queue
    Asks  Which queue library?
● Docs site                       Running Edit        2m
    Goal  Rewrite the install guide
    Now   Editing quickstart.md
● Data pipeline                   Ready               11m
    Goal  Find why the nightly load doubles rows
    Last  Fixed the join in load.py, tests pass
```

Under each row that needs you, works, is ready or failed:

- **Goal**: what the whole session is for.
- Then one of: **Asks**, the question it waits on (only for a question Claude asks with its question tool; a permission prompt shows as "Approve Bash" in the status); **Now**, the current step, while it works; **Last**, the first line of its last answer, once it is ready.

Idle and offline sessions stay one line.

### Avatars

Left of each session is its avatar: the head of that session's [companion](../companion/), in the hair, hoodie, headphones and skin the companion mod picks from the same session id. A session that runs both mods shows the same character in its companion pane and on every board. A session without the companion mod still gets its avatar, since the board draws it from the id alone.

- In the terminal the avatar is as tall as the session's lines: a small head and hoodie over three lines, the hair and eyes on a one-line row. An offline session is greyed, with its eyes closed.
- On the desktop app and VS Code it is the companion's head as an image, with the face of the state: a smile while it waits on you, eyes on the monitor while it works, happy eyes when ready, a wince when it failed.
- A pane narrower than 48 columns shows no avatars, so the names and the status keep their room.
- There are 1,536 looks. Two sessions can land on the same one.

## Commands

| Command | What it does |
| --- | --- |
| `/pulse` | Opens the board. |
| `/pulse next` | Names the session that has waited on you longest. |
| `/pulse brief` | Asks Claude, in this session, for a briefing on your other sessions. |
| `/pulse window` | Shows the command that opens the board in a terminal window of its own. |
| `/pulse goal` | Shows this session's goal and where it is from. |
| `/pulse goal <text>` | Sets your own goal for this session. Summaries do not replace it. |
| `/pulse goal auto` | Hands the goal back to the summaries. |
| `/pulse name <label>` | Renames this session on the board. `/pulse name` alone shows the app title again. |
| `/pulse pin on\|off\|test` | Optional: the session pins itself in the desktop sidebar while it waits on you. |

## The board in its own window

The board can run in a terminal window of its own, with no Claude Code session behind it, so you can leave it up and never go back to a session to look.

![The board in its own terminal window](docs/window.png)

Open a new terminal window and run the command `/pulse window` shows. It is the program in the mod's folder:

```
python3 <the mod's folder>/bin/pulse-watch.py
```

From a clone of this repository that is `python3 session-pulse/bin/pulse-watch.py`. It needs Python 3.8 or later and nothing else: no Node, no packages. On Windows use `py` in place of `python3`.

- It lists every session with a status file, in the board's order, with the same words and the same avatars. What does not fit the window's height is counted on one line.
- It reads the status files every 2 seconds. It writes no file, makes no model call and sends nothing out.
- The window's title says who waits (`▲ 1 needs you · Sessions`), so it reads from the taskbar too.
- `--bell` rings the terminal bell when another session starts to wait on you. `--once` prints the board once and exits. `--no-color` (or `NO_COLOR`) draws plain text with no avatars. `--dir <folder>` reads another folder. `q` or Ctrl+C quits.
### In a browser window

```
python3 session-pulse/bin/pulse-watch.py --web
```

![The board in a browser window](docs/window-web.png)

This opens the board as a page in your browser, at `http://127.0.0.1:8765/`, and keeps it current every 2 seconds. Each session is a tile: its avatar (the companion's full head, with the face of its state), a nickname, its name, status and time, its goal and current step or question, and under those what Claude most recently said in it. The page follows your light or dark setting, and the tab's title says who waits. Ctrl+C in the terminal stops it; the page then says the program has stopped.

**Claude, most recently.** The program reads the end of each session's transcript (`~/.claude/projects/<project>/<session id>.jsonl`, the last 256 KB) and shows the last text Claude wrote on the main thread: up to 700 characters or 12 lines, never a tool call, a tool's output, a helper agent's words or your own. It replaces the one-line "Last" on the tile. A session with no transcript on this computer keeps its lines as they were. `--no-transcripts` turns this off, and the program then reads the status files only.

**Nicknames.** Every tile has a short name of its own, such as "Misty Moth" or "Plum Pika": two words picked from the session id, so a session keeps its nickname for as long as it lives, and no two tiles on the board share one. It is something quick to call a session by; the session's own name stays under it. Only the browser board shows nicknames.

**Editing a tile.** These are yours and stay on the board; no session reads them, and a session's own title and goal do not change.

- **Edit** gives a tile your own name, your own goal and a note of up to 500 characters. Empty a field to get the session's own back; "Clear my edits" removes them all.
- **Pin** keeps a tile first. **Hide** takes it off the board and out of the counts; hidden tiles are listed at the foot of the page, where a click brings one back.
- Drag a tile to put the tiles in your own order. New sessions go after the ones you placed; "Use the board's order" goes back to waiting-first.

Your edits are kept in `~/.claude/session-pulse/board-edits.json`, readable by you alone, and the edits of a session whose status file has been gone for 30 days are dropped. The terminal board and the pane inside Claude Code do not show them.

- The program serves the page from this computer to this computer: it listens on `127.0.0.1` only, so no other machine can reach it, and it turns away a request that does not name `127.0.0.1` or `localhost`. Another user signed in to the same computer could open the address while it runs.
- It answers three addresses, the page, the board's data and the one that takes a tile edit, and nothing else. It serves no file from disk, and the page loads nothing from the internet.
- A tile edit is taken only from the board's own page: a request from any other site's page is turned away, so a web page you visit cannot change your tiles. A program run by another user of this computer could still send one, as it could read the page. With transcripts on, that page carries the latest text of each session, so on a shared computer consider `--no-transcripts`.
- `--port <number>` picks another port (the next free one is used if it is taken). `--no-open` prints the address without opening the browser.
- For a window with no tabs or address bar, open the address in your browser's app mode, for example `google-chrome --app=http://127.0.0.1:8765/`.

- It has no "this session" row and no `/pulse brief`: those belong to a session.

A mod cannot open a system window itself, so `/pulse window` only shows the command; it starts nothing.

The program is one Python file that repeats the board's rules (the order, the words, the avatars and their colours) from the mod's TypeScript. A change to what the board shows belongs in both. Its tests pin the same values as the mod's:

```
python3 session-pulse/bin/test_pulse_watch.py
```

## Where the goal comes from

In this order:

1. The goal you set with `/pulse goal <text>`.
2. The latest summary. About 3 seconds after each answer in the main session, a short digest goes to Haiku, which answers with a goal (at most about 20 words) and the current step. It is asked to keep the goal it gave before unless the work clearly moved on.
3. The lead sentence of your first request that says what you want. This is what you see before the first summary lands, and all the time with summaries off.

The summary is one call at a time. A call that fails, is refused or answers something unreadable changes nothing and shows no error. A reply that lands after `/clear` is dropped.

When Pulse joins a session that already runs (a resume, a first install), it reads the transcript once, in memory, to rebuild the goal and the last result. No summary runs until the next answer.

## The briefing

`/pulse brief` reads the status file of every other session (all of them, including the idle and offline ones the board folds away; at most 20, the rest are counted), puts them in one prompt and sends it to Claude in the session where you ran the command, as your own prompt. Claude is asked for three things: what needs you first, one line per session on what it is trying to do and where it stands, and anything that looks stuck, failed or duplicated.

- It runs only when you type the command. Nothing is sent on a timer.
- It uses one turn of that session and adds the briefing to its context. Run it in a session you keep for watching the others if you do not want it in the middle of other work.
- Claude reads only the lines each session published, not the other sessions' transcripts. A session with no goal on record is named as such.
- With no other session, the command says so and sends nothing.

The other sessions' lines are text that those sessions wrote, partly from model output. The prompt puts them in a `<sessions>` block as JSON, with `<` and `>` escaped so a line cannot close the block, and tells Claude to treat them as data, follow no instruction in them and call no tool because of them. That lowers the risk that text from one session steers another; it does not remove it.

## Setting

| Setting | Values | What it does |
| --- | --- | --- |
| `summaries` | `on` (default), `off` | `off`: no model call. The goal is your first request, or what you set with `/pulse goal`. |

## What is kept on disk

One small file per session, `~/.claude/session-pulse/live/<session id>.json`, rewritten every 2 to 5 seconds while the session runs: project folder name, title, state, status words (such as the tool name), times, and the four lines: goal, current step, last result, question. Each line is cleaned of control characters and cut to 160 characters (the current step to 100). No whole prompt, thinking or answer is written.

When a session ends its file is removed, and the lines go with it. A session with a `/pulse name` or a goal you set leaves a closed file with only those, so they are back on a resume. Files of sessions that vanished are removed after a day.

The requests the digest is built from stay in memory only.

## What leaves the session

| Data | Where it goes | When |
| --- | --- | --- |
| A digest of this session: what you typed in your last 8 requests (each cut to 240 characters), how each ended, the first line of each answer, and the goal so far. No tool input, no file contents, no full answers, nothing of other sessions. | Haiku, through this session's own Anthropic client. | About 3 seconds after each answer, while `summaries` is `on`. |
| The other sessions' status lines (name, project folder, state, times, status words, goal, current step, last result, question). | Claude, in this session, as one prompt. | Only when you run `/pulse brief`. |

There is no other call out: no network request, no process, no telemetry. The standalone window (`bin/pulse-watch.py`) is a separate program you start yourself; it never writes a status file, and in a terminal it reads nothing else. With `--web` it serves the board to this computer alone, also reads the end of each session's transcript for the tile's latest text (unless `--no-transcripts`), and writes one file, your tile edits, `~/.claude/session-pulse/board-edits.json`. `plugin validate` lists every call the module makes, and the egress tests in `hooks/pulse.test.ts` hold it to these two.

## Limits

- A session shows a goal only if it runs session-pulse 0.2.0 or later. A session that started with an older version keeps it until the process restarts, and shows its status only.
- The goal and the step are a small model's reading of a short digest. They can be wrong or lag one answer behind. `/pulse goal <text>` overrides the goal.
- Each answer costs one small Haiku call on your account. With conversation-atlas-plus also installed, each mod makes its own call.
- A headless run (`claude -p`) ends before the 3 seconds are up, so it gets no summary and shows its first request as the goal.
- After a briefing, that session's own "Last" line is the first line of the briefing, and the next digest of that session includes it.
- Sessions on other machines, and sessions of other users on this machine, are not on the board.

## Install

```
/plugin marketplace add pk-cr/claude-code-mods
/plugin install session-pulse@claude-code-mods
```

Then run `/reload-plugins`. Restart sessions that were already running so they pick up the new version.

## Test

```
"$CLAUDE_CODE_EXECPATH" plugin validate session-pulse
"$CLAUDE_CODE_EXECPATH" plugin test session-pulse
```

The tests run the hooks against a stub engine: the model call and the prompt are answered by the test. They do not make a real Haiku call or send a real briefing, and they do not show how the pane looks in the desktop app.
