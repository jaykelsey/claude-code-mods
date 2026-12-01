# clawd

Clawd, a pixel mascot at the right end of the band above the prompt. The other mods' band rows (mod-dock, session-pulse, usage-meter) stay on the left. Desktop and VS Code only: the terminal, a band narrower than 70 columns and a survey get the band unchanged.

## Scenes

![All sixteen scenes, each on a dark and a light band](docs/scenes.png)

| Trigger | Scene |
| --- | --- |
| Main turn starts | working (laptop) |
| Main turn runs with the context at 85% of the compaction point or more | backpack: the working scene, with Clawd under a heavy pack |
| Main-loop tool call | read (Read, Grep, Glob), terminal (Bash, Monitor), write (Edit, Write), web (WebFetch, WebSearch, browser MCP), delegate (Agent) |
| A main-loop Bash test run ends (npm/pnpm/yarn/bun test, jest, vitest, pytest, cargo test, go test, `plugin test` and the like) | cheer when it passed, facepalm when it failed, for 5 s |
| A main-loop Bash `git commit` succeeds | commit: Clawd plants a flag on the branch, for 5 s |
| A permission ask open 1.5 s or more, or AskUserQuestion / ExitPlanMode | waiting: Clawd waves with a `!` bubble |
| Subagents running and no fresher tool | delegate |
| Main turn ends with an answer | done: a confetti dance for 6.5 s, then relax for 4 min, then idle |
| Main turn ends in an error or a refusal | oops: Clawd sits dazed by a smoking laptop for 8 s, then idle |
| Main turn aborted | idle |
| Nothing for 20 min (after a party: 20 min after relaxing ends) | sleep: a nightcap and drifting z's, until anything happens |

Subagents' own tools do not change the scene: agent-radar draws each subagent.

The first rule that holds decides the scene (`sceneFor` in `hooks/mood.ts`):

1. waiting. It wins over everything.
2. In a main turn: a reaction (cheer, facepalm, commit) for its 5 s, then the fresh tool's scene, then delegate while subagents run, then working or backpack.
3. After a main turn: done or oops, then delegate while subagents run, then relax, then idle, then sleep. A turn's end drops its reaction, so the party plays at once.

A reaction needs a result Clawd can trust. The command must have run (a refused one never counts), ended (not moved to the background or interrupted), and its status must be the test run's or the commit's own: `cd app && npm test` counts, `npm test | tail` and `npm test; echo done` do not, because the shell reports the last command's status there.

The waiting scene ends when the ask is answered: as the tool starts to run after a yes, or as the call comes back refused after a no.

## Sounds

Off by default. Set the mod's option `sounds` to `on` (in `/config`) to hear two short chiptune clips:

- `sounds/done.wav` once as the done party starts,
- `sounds/needs-you.wav` once as each waiting scene begins.

The clips follow the scene, also where Clawd is not drawn (the terminal). Claude Code plays them: with `afplay` on macOS; a Linux or Windows terminal has no player and stays silent; an app that shows a cloud, Linux or Windows session may play them itself. Both are the mod's own files (PCM WAV, 16-bit mono, 22050 Hz, about 25 KB each), written by `sounds/make_sounds.py` (Python standard library only). Nothing is fetched.

## Design rules

- The band hook wraps the band's arrangement (`AbovePromptList`): it calls `next(e)` and puts the result, the engine's stack of the other mods' rows, on the left. It never draws in place of another mod, and it draws no row of its own.
- Each scene change redraws the whole band and gives other mods' buttons new press handles. So two scenes in one turn (tool scenes and reactions) change at most every 4 s, and nothing redraws on a timer alone.
- The animation is CSS keyframes inside the SVG. A scene keeps the same SVG string, so a redraw that keeps the scene keeps its image.
- `prefers-reduced-motion` stops all motion.
- Every scene has its own alt text.
- Calls: `$.clock`, `$.state`, `$.ui.resolve`, `$.session.usage` (token counts: the plain reading and the local `summary` breakdown, for the compaction point) and, with `sounds` on, `$.audio.play` of the mod's own two files. No other file reads, no processes, no network.
- A sound never holds up a hook: it is started and not awaited, and a failure to play is dropped.

The idea (an SVG band mascot animated by CSS) comes from pixel-buddy (github.com/hamymarnie/marnie-plugins). That repository has no license, so no code was copied: the engine, the sprites and the scenes here are new.

## Files

- `hooks/scene.ts`: the sprites, keyframes and 16 scenes (pure)
- `hooks/mood.ts`: which scene shows, from the session facts; which commands are test runs and commits (pure)
- `hooks/register.tsx`: the hooks
- `hooks/clawd.test.ts`: 60 tests
- `sounds/`: the two clips and `make_sounds.py`, which writes them

## Check

```bash
"$CLAUDE_CODE_EXECPATH" plugin validate clawd
"$CLAUDE_CODE_EXECPATH" plugin test clawd
```
