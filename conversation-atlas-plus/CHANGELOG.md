# Changelog

## 0.4.0: fixes from a review

Behaviour that changed:

- A summary no longer closes your tasks. A task it reads as finished shows "looks finished" on its
  row and in `/atlas tasks`; Done closes it, Still open keeps it and stops the summary asking. Tasks
  version 0.3 closed this way keep "done · auto" and can be reopened. The summary still sets the
  title and the automatic goal by itself, and the README now says exactly that.
- A suggestion you accept keeps its origin. A task taken from a summary, and a goal pinned from the
  summary or from Claude Code's `/goal`, are passed on to Claude as "a suggestion the user accepted"
  (the line with each prompt, the Ask Claude and Background prompts; the digest names such a goal
  as accepted), not as set by you.
  A goal pinned from your own first request stays yours.
- The open row of a suggestion or a task, and a goal too long for its row, now show the whole text
  above the buttons that send, keep or pin it. Before, a suggestion showed cut to one line while the
  buttons used all of it.
- A desktop session that names no folder is no longer listed: only those in this folder are.
- `/atlas task` says "Already on your list: …" when an open task of yours says the same, in place of
  "Task added".
- "this Mac" is "this computer" in `/atlas status`, the settings and the README.

Fixes:

- Subagent turns are told from yours by the engine's agent id on `turn.start`, not by the first 80
  characters of prompts. A prompt of yours that starts like a subagent's prompt is a request again,
  and a subagent's turn no longer shows as your request, stops your real one, counts a turn or
  answers Claude's open questions.
- Text in any script: the normal form keeps letters and digits of every alphabet. Before, text with
  no ASCII letters (Japanese, Russian, …) all compared as equal: a second task was dropped while the
  command said "Task added", Ask Claude on a suggestion could send another task, a second chapter
  went missing, and Dismiss did nothing. An empty normal form never matches.
- Watching never breaks what it watches. Every step that follows a prompt, a turn, a tool call or an
  agent is guarded, and the hooks that pass a result on carry a `.catch` that replays it. A tool
  result that holds itself or a BigInt no longer makes the tool-call hook fail, and a saved map with
  rows of the wrong shape (a null, a missing text) is read without those rows.
- Activity rows get an id one past the highest in the map. Before, ids restarted at `a1` after a
  reload or a resume and ended old rows a second time.
- `/clear` and resume: the map is bound to the new session at once (`classic.SessionStart` and
  `session.load`), not at your next prompt. A press in between is dropped; before, it replaced the
  map with an empty one saved under an empty id. A Haiku summary or a Sync still on its way for the
  old session is dropped, not applied to the new one.
- The desktop app's session list is no longer asked for every minute where it never answers: after a
  failed read Atlas waits 2 minutes, then 4 more, and after the third failure in a row stops until
  the next session. A read that works is repeated every minute as before.

Docs:

- The README says what is stored and where: prompt excerpts (300 characters), reply first lines,
  shell-command heads and file paths for your last 10 sessions, in the plugin store.
- The `summaries` setting says that `off` does not stop Ask Claude and Background.
- The `/atlas` argument hint lists `ask`, `bg` and `reset`.

## 0.3.0: hand tasks to Claude, and tasks that close by themselves

- Ask Claude: press one of your tasks, or a suggested item, to send it to Claude in this session as
  your own words. The task follows the turn: "queued for Claude", "with Claude", then done, or back
  to waiting with the reason. `/atlas ask <n>` does the same.
- Background: give a task to a fork of this session, which knows the conversation so far. The task
  closes when the agent ends, and your next prompt tells Claude once. `/atlas bg <n>` does the same.
- Tasks close without you. Claude ends a reply with `Atlas: done <id>`: the alignment line now lists
  your open tasks with ids and asks for that line. Summaries name tasks they see finished ("done · auto").
- Reopen undoes an automatic close. A reopened task stays open through summaries. Only Claude's own
  report closes it again.
- Start is gone from task rows. Ask Claude replaces it.
- Two new calls, both inside your session and both only on your press: `$.prompt.submit` and
  `$.agent.spawn`. `tests/egress.test.tsx` fails on either one without a press.

## 0.2.1: automatic goal

- The goal fills in by itself: your first request, then each summary's reading of the whole session.
  A summary that only rewords the goal keeps the old words, and one with no goal keeps the last.
- Your own goal overrides it: Edit, or Pin to keep the automatic goal fixed; Use auto (or
  `/atlas goal auto`) hands it back. Claude Code's /goal comes before the automatic goal.
- Only a goal you set rides along with prompts; the automatic goal is shown, never sent.
- The first request is read from a "Task:" line when a brief has one, and label lines are skipped.
- Version 0.1 store keys are removed again every minute, in case another session writes them back.

## 0.2.0: rebuild

- One view: Goal, Now, Tasks, Open questions, Conversation, Activity, Working files, Sessions.
- Tasks come from real lifecycles: subagents, background shells and monitors, sessions Claude starts,
  Claude's todo and plan lists, and tasks you add.
- Claude's questions close when you reply. The conversation shows one line per request with the first
  line of the reply, grouped by the chapters Claude marks.
- No guessed goal. Your goal rides along with each prompt as one line (`/atlas align`). Summaries
  suggest a goal, outstanding work and open threads; nothing is adopted until you press a button.
- Summaries: a Haiku digest after each answer and `/atlas sync` (a Claude fork over the session), both
  through the session's own Anthropic client. Setting: `summaries`.
- Sessions list: Atlas's local records plus the Claude desktop app's session list. Setting: `desktopSessions`.
- The transcript is replayed when Atlas joins a running session.
- Outbound calls are limited to the three above; `tests/egress.test.tsx` holds it.
- Removed: the observe tool, detours, return packets, decision weights, chips, Trail and Evidence tabs,
  project save files, golden snapshots. Version 0.1 keys in the plugin store are deleted on first load.

## 0.1.0: fork of Conversation Atlas 0.1.0

- Added a TASKS section fed by TodoWrite and the Task tools, and `/atlas task`.
- Engine-only observer by default; the observe tool registered only after the Claude observer was chosen.
- Stored prompt text capped at 400 characters; save files without a project root rejected.
- A refused observe tool fell back to engine-only mode without a message.
