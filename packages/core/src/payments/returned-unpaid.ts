/** SOURCE OF TRUTH: ReturnedWhy, returnedError, returnedWhy — WHAT: the mark on a payment attempt the shopper came back from unpaid, and why / WHY: only a marked attempt lets the same cart be checked out again (`order/checkout-reopen.ts`), and checkout tells the shopper what happened (owner, 20 Dec 2026) */

/**
 * What checkout tells the shopper about the payment they came back from:
 * - `declined`: the gateway, bank or lender said no;
 * - `timeout`: it took too long;
 * - `checking`: the gateway has a try it has not settled yet, so money may still move;
 * - `unfinished`: it was closed, cancelled or left before paying.
 */
const RETURNED_WHYS = ['declined', 'timeout', 'checking', 'unfinished'] as const
export type ReturnedWhy = (typeof RETURNED_WHYS)[number]

const PREFIX = 'The shopper went back to checkout without paying'
const MARK = new RegExp(`^${PREFIX} \\((${RETURNED_WHYS.join('|')})\\)`)

/** The `error` kept on the attempt; the gateway's own words stay after it for the merchant. */
export const returnedError = (why: ReturnedWhy, gatewayWords?: string | null): string =>
  `${PREFIX} (${why})${gatewayWords ? `: ${gatewayWords}` : ''}`

/** Why the shopper came back from this attempt, or null when they did not. */
export const returnedWhy = (error: string | null | undefined): ReturnedWhy | null =>
  (error?.match(MARK)?.[1] as ReturnedWhy | undefined) ?? null

/** The kind of failure in a gateway's own words. */
export function whyFromWords(words: string | null | undefined): ReturnedWhy {
  if (!words) return 'declined'
  if (/time[ds]?[ -]?out|expired|took too long/i.test(words)) return 'timeout'
  if (/cancel|closed|abandon|dismiss|void/i.test(words)) return 'unfinished'
  return 'declined'
}
