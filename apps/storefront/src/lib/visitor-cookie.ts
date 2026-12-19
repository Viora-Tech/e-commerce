/**
 * Anonymous per-browser id for the live-visitor count and session reports; never linked to a
 * person. With analytics consent the cart and its order keep it, so the order page can count
 * the sessions before the order.
 */
export const VISITOR_COOKIE = 'wc_vid'
export const VISITOR_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Only our own ids reach Dragonfly; anything else is treated as absent. */
export function parseVisitorId(value: string | undefined): string | null {
  return value && UUID.test(value) ? value : null
}

/**
 * "This browser is in the store's tests": set by the visit beacon while the store runs a
 * GrowthBook experiment or an A/B rollout and the shopper allowed analytics (`lib/ab-marker.ts`),
 * removed once nothing runs. Only with it does the visitor id draw a variant, so a page for a
 * visitor without it is the Control, the same page a visitor without cookies gets. That keeps
 * `wc_vid` out of the CDN's bypass list; `wc_ab` is in it (`lib/edge-cache.ts`).
 */
export const AB_COOKIE = 'wc_ab'
/** A day; each beacon renews it while a test runs. */
export const AB_COOKIE_MAX_AGE = 60 * 60 * 24

/** The visitor id tests may draw from: only with the test marker set, else null (the Control). */
export function testVisitorId(visitor: string | undefined, marker: string | undefined): string | null {
  return marker === '1' ? parseVisitorId(visitor) : null
}
