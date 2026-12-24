/**
 * Shadow mode for the Rust storefront's pages (off unless `STOREFRONT_RS_SHADOW` is set): for a
 * sampled share of the plain HTML page requests Next answers, the same request goes to the Rust
 * server in the background after the shopper already has Next's page, and the two answers are
 * compared. Nothing a shopper gets ever comes from Rust here; the result is one log line.
 *
 * Pure: the sampling, the normalising and the comparison. `shadow-run.ts`
 * does the request and the logging; `apps/storefront-rs/tools/page_parity/shadow_report.py`
 * reads the log lines back.
 */

/** The log line's `event`, which the report script looks for. */
export const SHADOW_EVENT = 'rs-shadow'

/**
 * The share of plain page requests to shadow, from `STOREFRONT_RS_SHADOW` (`0.05` = 5%). Unset,
 * empty, zero, negative or not a number turns it off; anything above 1 means every request.
 */
export function shadowRate(raw: string | undefined): number {
  const value = Number(raw?.trim() || '0')
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.min(1, value)
}

/** Whether this request is shadowed; `roll` is a number in [0, 1) (`Math.random()`). */
export function shadowSampled(rate: number, roll: number): boolean {
  return rate > 0 && roll < rate
}

/**
 * The page with what differs on every request taken out: CSP nonces (each side may write its own)
 * and millisecond timestamps (consent and pop-up cookies stamp `Date.now()`).
 */
export function shadowNormal(html: string): string {
  return html.replace(/nonce="[^"]*"/g, 'nonce="N"').replace(/\b1[0-9]{12}\b/g, 'TS')
}

/** Where two pages first part, with a little of each around it. */
export type ShadowDifference = { at: number; next: string; rust: string }

const AROUND = 120

/** The first character where the two pages differ, or null when they are the same. */
export function firstDifference(next: string, rust: string): ShadowDifference | null {
  if (next === rust) return null
  const shorter = Math.min(next.length, rust.length)
  let at = 0
  while (at < shorter && next.charCodeAt(at) === rust.charCodeAt(at)) at++
  const from = Math.max(0, at - AROUND / 2)
  return { at, next: next.slice(from, at + AROUND), rust: rust.slice(from, at + AROUND) }
}

/** What Next did with the page: drew it plain, or handed it to React with a reason. */
export type NextSide = { html: string } | { skip: string }

/** What Rust answered: its status, its skip reason (`x-plain-skip-reason`) and body. */
export type RustSide =
  | { status: number; skip: string | null; html: string }
  | { error: 'timeout' | 'unreachable' }

/**
 * How the two compared:
 * - `equal` / `diff`: both drew the page; `diff` carries the first difference.
 * - `skip-same` / `skip-differs`: both handed it to React, with the same reason or not.
 * - `rust-skipped`: Next drew it, Rust handed it back (the reason in `rustSkip`).
 * - `rust-drew`: Next handed it back, Rust drew it (Rust must never draw a page Next would not).
 * - `rust-status`: Rust answered something else (an error page); `error`: no answer at all.
 */
export type ShadowOutcome =
  | 'equal'
  | 'diff'
  | 'skip-same'
  | 'skip-differs'
  | 'rust-skipped'
  | 'rust-drew'
  | 'rust-status'
  | 'error'

export type ShadowResult = {
  outcome: ShadowOutcome
  nextSkip?: string | undefined
  rustSkip?: string | undefined
  rustStatus?: number | undefined
  difference?: ShadowDifference | undefined
  error?: string | undefined
}

/** Compares Next's answer with Rust's. */
export function compareShadow(next: NextSide, rust: RustSide): ShadowResult {
  if ('error' in rust) return { outcome: 'error', error: rust.error }
  const nextSkip = 'skip' in next ? next.skip : undefined
  const rustSkip = rust.skip ?? undefined
  if (rust.status === 404 && rustSkip) {
    if (nextSkip === undefined) return { outcome: 'rust-skipped', rustSkip }
    return { outcome: nextSkip === rustSkip ? 'skip-same' : 'skip-differs', nextSkip, rustSkip }
  }
  if (rust.status !== 200) return { outcome: 'rust-status', rustStatus: rust.status, nextSkip }
  if (nextSkip !== undefined) return { outcome: 'rust-drew', nextSkip }
  const difference = firstDifference(
    shadowNormal((next as { html: string }).html),
    shadowNormal(rust.html),
  )
  return difference ? { outcome: 'diff', difference } : { outcome: 'equal' }
}
