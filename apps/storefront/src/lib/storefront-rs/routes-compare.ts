/*
 * Pure helpers for the checkout redirect routes' Rust shadow (step 9, routes-shadow.ts): how two
 * redirect `Location`s are compared and what of them is written to the log.
 */

/**
 * What of a `Location` is compared. Signed tokens change every time they are minted, so:
 * - an order-view token (`?t=` / `&t=`) becomes `t=*`;
 * - a checkout hand-off token (`/c/<store>.<cart>.<customer|->.<expiresMs>.<mac>`,
 *   core checkout/handoff.ts) keeps its three ids and drops its expiry and mac.
 */
export function normaliseLocation(location: string | null): string {
  return (location ?? '')
    .replace(/([?&])t=[^&]*/g, '$1t=*')
    .replace(/\/c\/([^./?#]+)\.([^./?#]+)\.([^./?#]+)\.[^/?#]*/, '/c/$1.$2.$3.*')
}

/** A normalised `Location` as written to the log: a hand-off's ids (cart, shopper) are left out. */
export function loggedLocation(normalised: string): string {
  return normalised.replace(/\/c\/[^?#]*/, '/c/*')
}

const HANDOFF_PARTS = ['store', 'cart', 'customer'] as const

/** The hand-off ids that differ between two normalised `Location`s (`cart,customer`), or ''. */
export function handoffPartsDiffering(a: string, b: string): string {
  const ids = (s: string): string[] | null => {
    const m = /\/c\/([^./?#]+)\.([^./?#]+)\.([^./?#]+)\.\*/.exec(s)
    return m ? [m[1] ?? '', m[2] ?? '', m[3] ?? ''] : null
  }
  const x = ids(a)
  const y = ids(b)
  if (!x || !y) return ''
  return HANDOFF_PARTS.filter((_, i) => x[i] !== y[i]).join(',')
}

/**
 * TS's `Location` against Rust's plan's: `same`, or the log line with both sides (tokens and
 * hand-off ids left out, the differing id names added).
 */
export function compareLocations(
  ts: string | null,
  rs: unknown,
): { same: true } | { same: false; detail: string } {
  const a = normaliseLocation(ts)
  const b = normaliseLocation(typeof rs === 'string' ? rs : null)
  if (a === b) return { same: true }
  const parts = handoffPartsDiffering(a, b)
  return {
    same: false,
    detail: `ts=${loggedLocation(a)} rs=${loggedLocation(b)}${parts ? ` ids=${parts}` : ''}`,
  }
}
