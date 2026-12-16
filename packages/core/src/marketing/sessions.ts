import { cart, marketingSession, type StoreTx } from '@commerce/db'
import { and, eq, sql } from 'drizzle-orm'
import { type Attribution, compactAttribution } from './attribution'

/**
 * Record the start of a storefront session with the channel it arrived on.
 * Called by the beacon only when a new session begins, so this is one row
 * per session, not per page view.
 */
export async function recordMarketingSession(
  tx: StoreTx,
  storeId: string,
  input: { visitorId: string; attribution: Attribution; at?: Date | undefined },
): Promise<void> {
  const a = input.attribution
  await tx.insert(marketingSession).values({
    storeId,
    visitorId: input.visitorId.slice(0, 64),
    channel: a.channel,
    source: a.source ?? null,
    medium: a.medium ?? null,
    campaign: a.campaign ?? null,
    content: a.content ?? null,
    term: a.term ?? null,
    referrer: a.referrer ?? null,
    landingPath: a.landing ?? null,
    campaignId: isUuid(a.campaignId) ? a.campaignId : null,
    automationId: isUuid(a.automationId) ? a.automationId : null,
    startedAt: input.at ?? new Date(a.at),
  })
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function isUuid(v: string | undefined): v is string {
  return Boolean(v && UUID.test(v))
}

/**
 * Stamp an open cart with the shopper's anonymous visitor id (the `wc_vid` cookie, set only
 * with analytics consent); the order copies it so the order page can count their sessions.
 */
export async function setCartVisitor(
  tx: StoreTx,
  cartId: string,
  visitorId: string | null,
): Promise<void> {
  if (!visitorId) return
  await tx
    .update(cart)
    .set({ visitorId: visitorId.slice(0, 64) })
    .where(and(eq(cart.id, cartId), eq(cart.status, 'open')))
}

/**
 * Stamp an open cart with the touch that brought the shopper; the order copies it. A Meta ad click
 * already on the cart stays unless the touch carries a newer one: a recovery email opened in
 * another browser must not lose it (`dropCartAdClick` removes it on a no).
 */
export async function setCartAttribution(
  tx: StoreTx,
  cartId: string,
  attribution: Attribution | null,
): Promise<void> {
  if (!attribution) return
  await tx
    .update(cart)
    .set({
      attribution: sql`${JSON.stringify(compactAttribution(attribution))}::jsonb || case
        when ${cart.attribution}->'adClick'->>'at' > ${attribution.adClick?.at ?? ''}::text
        then jsonb_build_object('adClick', ${cart.attribution}->'adClick') else '{}'::jsonb end`,
    })
    .where(and(eq(cart.id, cartId), eq(cart.status, 'open')))
}

/** The shopper said no on the banner: the ad click leaves their open cart. */
export async function dropCartAdClick(tx: StoreTx, cartId: string): Promise<void> {
  await tx
    .update(cart)
    .set({ attribution: sql`${cart.attribution} - 'adClick'` })
    .where(and(eq(cart.id, cartId), eq(cart.status, 'open'), sql`${cart.attribution} ? 'adClick'`))
}
