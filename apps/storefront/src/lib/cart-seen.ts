/** SOURCE OF TRUTH: the Cart drawer's stats from the browser — WHAT: `sendCartSeen` reports a drawer open or the upsell cards seen to `/api/cart-seen`, in the background / WHY: sent as a server action it queued ahead of the drawer's contents read (Next runs actions one at a time) and held the drawer back by ~0.5 s (owner, 31 Dec 2026) */

export const CART_SEEN_PATH = '/api/cart-seen'

/** Fire and forget: a beacon (never waits, survives the page closing), else a keepalive fetch. */
export function sendCartSeen(kind: 'drawer_open' | 'upsell_view'): void {
  const body = JSON.stringify({ kind })
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      if (navigator.sendBeacon(CART_SEEN_PATH, new Blob([body], { type: 'application/json' })))
        return
    }
    void fetch(CART_SEEN_PATH, {
      method: 'POST',
      body,
      keepalive: true,
      headers: { 'content-type': 'application/json' },
    }).catch(() => undefined)
  } catch {
    // Stats never get in the shopper's way.
  }
}
