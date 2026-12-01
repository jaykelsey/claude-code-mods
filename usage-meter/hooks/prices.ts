// The price table. Dollars per million tokens.
//
// Source: the Claude API reference bundled with Claude Code 2.1.333, read on
// PRICES_AS_OF: claude-api/shared/models.md ("Model Descriptions"), with
// model-migration.md and prompt-caching.md beside it. The bundle carries no date of
// its own; the live page it points to is
// https://platform.claude.com/docs/en/about-claude/pricing. Check that page again
// when a model ships. The "Check" row of the pane compares the estimate with the
// engine's own cost total, so a wrong row shows.
//
// Cache reads are not one fixed fraction of the input price: 0.1x for most models,
// 0.05x on Opus 5.5 and Sonnet 5.5, 0.025x on Fable 5.1 and Fable 5.2. Cache writes
// are 1.25x (5-minute) and 2x (1-hour) everywhere (prompt-caching.md, "Economics").
// So each row keeps its own five rates.
//
// Changed on 2026-12-01, against the table of 2026-10-07:
//   added    claude-fable-5-2 and claude-mythos-5-2
//   changed  claude-sonnet-5-5 cache read, $0.20 to $0.10 (the source says $0.10 in
//            models.md, model-migration.md and prompt-caching.md alike)
// Not in the source, so kept as they were and marked UNCONFIRMED:
//   claude-opus-4-7, claude-opus-4-6, claude-opus-4-5, claude-sonnet-4-5

export const PRICES_AS_OF = '2026-12-01'

/** Past this many days the pane says the table is old: a newer model may be missing or repriced. */
export const PRICES_STALE_DAYS = 45

export type Price = {
  /** Uncached input. */
  in: number
  /** Cache write, 5-minute lifetime (1.25x input). */
  w5: number
  /** Cache write, 1-hour lifetime (2x input). */
  w1: number
  /** Cache read. */
  r: number
  /** Output. */
  out: number
}

export type PriceRow = Price & {
  /** The model id without a date suffix. */
  id: string
  /** A caveat the pane shows next to the model. */
  note?: string
}

// models.md, Claude Fable 5.2: "$8 / $40 per MTok; cache reads $0.20/MTok - 0.025x;
// 5-minute cache writes $10, 1-hour $16". Claude Mythos 5.2: "same ... per-token pricing".
const FABLE_5_2: Price = { in: 8, w5: 10, w1: 16, r: 0.2, out: 40 }
// model-migration.md, Claude Fable 5.1: "$10 / $50 per MTok, 5-minute cache writes
// $12.50, 1-hour cache writes $20 ... cache reads at $0.25 per MTok".
const FABLE_5_1: Price = { in: 10, w5: 12.5, w1: 20, r: 0.25, out: 50 }
// models.md, Claude Fable 5 / Claude Mythos 5: "same ... per-token pricing as Claude
// Fable 5.1, except cache reads at $1/MTok".
const FABLE: Price = { in: 10, w5: 12.5, w1: 20, r: 1, out: 50 }
// models.md, Claude Opus 5: "at Opus 4.8's pricing ($5/$25 per MTok)", which gives Opus
// 4.8 too. Cache read $0.50: Fable 5.1's $0.25 is "half of Claude Opus 5's"
// (model-migration.md), and reads are "0.1x on every other model". Writes by 1.25x and 2x.
const OPUS_5: Price = { in: 5, w5: 6.25, w1: 10, r: 0.5, out: 25 }
// model-migration.md, Claude Sonnet 5: "$2/$10 per MTok (Sonnet 4.6 is $3/$15)". Sonnet
// 5.5 is "at the same prices", writes "$2.50" and "$4", and its $0.10 read is "half
// Claude Sonnet 5's rate".
const SONNET_5: Price = { in: 2, w5: 2.5, w1: 4, r: 0.2, out: 10 }
// Sonnet 4.6 at $3/$15, from the line quoted above; cache rates by 0.1x, 1.25x and 2x.
const SONNET_4: Price = { in: 3, w5: 3.75, w1: 6, r: 0.3, out: 15 }

/** The note on a row whose price the current source does not state. */
const UNCONFIRMED = `price not in the ${PRICES_AS_OF} source; kept from the 2026-10-07 table`

export const PRICES: readonly PriceRow[] = [
  { id: 'claude-fable-5-2', ...FABLE_5_2 },
  { id: 'claude-mythos-5-2', ...FABLE_5_2 },
  { id: 'claude-fable-5-1', ...FABLE_5_1 },
  { id: 'claude-mythos-5-1', ...FABLE_5_1 },
  { id: 'claude-fable-5', ...FABLE },
  { id: 'claude-mythos-5', ...FABLE },
  // model-migration.md, Claude Opus 5.5: "$4 / $20 per MTok; 5-minute cache writes $5 and
  // 1-hour cache writes $8; cache reads $0.20 per MTok (0.05x base input)".
  { id: 'claude-opus-5-5', in: 4, w5: 5, w1: 8, r: 0.2, out: 20 },
  { id: 'claude-opus-5', ...OPUS_5 },
  { id: 'claude-opus-4-8', ...OPUS_5 },
  { id: 'claude-opus-4-7', ...OPUS_5, note: UNCONFIRMED },
  { id: 'claude-opus-4-6', ...OPUS_5, note: UNCONFIRMED },
  { id: 'claude-opus-4-5', ...OPUS_5, note: UNCONFIRMED },
  // model-migration.md, Claude Sonnet 5.5: "at the same prices - $2 / $10 per MTok ...,
  // 5-minute cache writes $2.50, 1-hour cache writes $4 ... except cache reads, at $0.10".
  { id: 'claude-sonnet-5-5', ...SONNET_5, r: 0.1 },
  { id: 'claude-sonnet-5', ...SONNET_5 },
  { id: 'claude-sonnet-4-6', ...SONNET_4 },
  { id: 'claude-sonnet-4-5', ...SONNET_4, note: UNCONFIRMED },
  // model-migration.md, Claude Haiku 5.5: "$0.10 / $0.50 per MTok input / output when the
  // prompt is 100K tokens or fewer, and $0.50 / $2.50 when it is longer; cache reads are
  // 0.1x the input rate, 5-minute cache writes 1.25x, and 1-hour cache writes 2x". A turn's
  // usage is summed over its requests, so the meter cannot tell which prompt was long.
  {
    id: 'claude-haiku-5-5',
    in: 0.1,
    w5: 0.125,
    w1: 0.2,
    r: 0.01,
    out: 0.5,
    note: 'a prompt over 100k tokens costs $0.50 / $2.50 per million; the meter cannot see one prompt, so the low tier is used',
  },
  // model-migration.md: "Claude Haiku 4.5 is $1 / $5 at any prompt length"; cache rates by the multipliers.
  { id: 'claude-haiku-4-5', in: 1, w5: 1.25, w1: 2, r: 0.1, out: 5 },
]

/**
 * The id a model groups under: lower case, with what a provider or a deployment adds
 * taken off. `claude-haiku-4-5-20251001` and `claude-haiku-4-5` are one model.
 *
 * Taken off: a `[1m]`-style suffix; Amazon Bedrock's `anthropic.` prefix, with a region
 * before it (`us.`, `global.`), and its `-v1:0` version; Google Cloud's `@YYYYMMDD`;
 * a `-YYYYMMDD` date. Nothing else: `claude-opus-5-5-fast` stays what it is.
 */
export function modelKey(model: string): string {
  return model
    .trim()
    .toLowerCase()
    .replace(/\[[^\]]*\]$/, '')
    .replace(/^(?:[a-z][a-z-]*\.)?anthropic\./, '')
    .replace(/-v\d+:\d+$/, '')
    .replace(/@\d{8}$/, '')
    .replace(/-\d{8}$/, '')
}

/** The row for a model id, or undefined when the table does not know it. An unknown id is never guessed. */
export function priceFor(model: string): PriceRow | undefined {
  const key = modelKey(model)

  return PRICES.find(row => row.id === key)
}

/** Days from `PRICES_AS_OF` to `now` (a time in ms). */
export function priceAgeDays(now: number): number {
  const asOf = Date.parse(`${PRICES_AS_OF}T00:00:00Z`)

  return Math.floor((now - asOf) / 86_400_000)
}

/** True once the table is more than `PRICES_STALE_DAYS` days old at `now`. */
export const isPriceStale = (now: number): boolean => priceAgeDays(now) > PRICES_STALE_DAYS
