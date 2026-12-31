import { headers } from 'next/headers'
import { cartUpsellSeenAction } from '@/lib/cart-upsell-actions'
import { clientIp, rateLimited } from '@/lib/rate-limit'
import { withEvlog } from '@/lib/request-log'

/** A drawer opens a few times a minute at most; this only stops floods. */
const SEEN_IP_RULE = { limit: 120, windowMs: 60_000 }

const done = () => new Response(null, { status: 204 })

/**
 * The Cart drawer was opened, or its upsell cards seen (`lib/cart-seen.ts` sends it with
 * `navigator.sendBeacon`). A route, not a server action: Next runs a page's server actions one
 * after another, so a stats write sent as an action held the drawer's contents read back by
 * about half a second (31 Dec 2026). The store, cart and drawer version come from the request,
 * as in `cartUpsellSeenAction`; the body names only the kind.
 */
export const POST = withEvlog(async (request: Request) => {
  const h = await headers()
  const origin = request.headers.get('origin')
  if (!h.get('x-store-id') || (origin && !origin.endsWith(`//${h.get('host')}`))) return done()
  const body = (await request.json().catch(() => null)) as { kind?: unknown } | null
  const kind = body?.kind
  if (kind !== 'drawer_open' && kind !== 'upsell_view') return done()
  const limited = await rateLimited('cart-seen:ip', clientIp(h), SEEN_IP_RULE)
  if (!limited.ok) return done()
  await cartUpsellSeenAction(kind).catch(() => undefined)
  return done()
})
