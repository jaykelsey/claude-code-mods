# usage-meter

Token, cost, context and rate-limit meter: a status entry, a band above the prompt, a cost line under each answer, a pane (Overview, Models, Agents, Diagnostics) and threshold toasts. It reads usage numbers only. It sends nothing out and stores nothing.

## What it shows

- **Status entry and band**: context fill, each rate-limit window with its pace, and the session's cost.
- **A line under each answer**, on by default: `↳ $0.31 turn + $2.00 agents · $3.42 session (est.) · 4.2k out · 94% cached`. The agents part is what subagents added since the last answer. `/meter footer off` turns the line off.
- **The pane**: Overview, Models, Agents (a tree with costs rolled up) and Diagnostics.
- **Toasts**: context at 80% and 90%, a rate-limit window at 75% and 90% or on pace to fill before it resets, and the session's cost at each multiple of `costAlertUsd` (10 by default; 0 or less turns it off). The cost alert counts from where the session stood when the meter began, so a `/clear` or a resume does not announce an old level again.

## Dollars are estimates

The engine's own total is shown where it keeps one (`est.`). Everything the meter attributes itself (a turn, a model, an agent, the line under an answer) comes from the price table in `hooks/prices.ts`, which carries its date and its source.

- A model the table does not know is never guessed. Its tokens are counted and its dollars are not, and every total that holds such a turn is shown as "at least": `$1.20+`. The pane says which models caused it.
- A cache write is priced by its lifetime, 5-minute or 1-hour.
- Claude Haiku 5.5 costs more for a prompt over 100k tokens. The meter cannot see one prompt's size, so it uses the lower tier; the Check row in Diagnostics shows the gap against the engine's total.
- When the table is more than 45 days old, Diagnostics says so.

## Commands

- `/meter` opens the pane.
- `/meter overview`, `/meter models`, `/meter agents`, `/meter diag` open the pane on that tab.
- `/meter refresh` reads the usage again.
- `/meter status` answers in text: the status entry, the token counts and the check against the engine's total.
- `/meter reset` clears the count and starts again from this turn.
- `/meter footer on` and `/meter footer off` turn the line under each answer on or off.

## Install

```
/plugin marketplace add pk-cr/claude-code-mods
/plugin install usage-meter@claude-code-mods
```

Then run `/reload-plugins`.

## Test

```
"$CLAUDE_CODE_EXECPATH" plugin validate usage-meter
"$CLAUDE_CODE_EXECPATH" plugin test usage-meter
```
