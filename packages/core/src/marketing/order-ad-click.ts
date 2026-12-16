/** SOURCE OF TRUTH: the Meta ad click an order keeps — WHAT: `orderAdClick`, the cart's own click of the last 7 days, else one on another cart of the same store with the same email or phone / WHY: an ad opens in Instagram's own browser and the shopper often buys later in Chrome, where nothing is known of the click; the contact typed at checkout in both is what ties them together */
import { cart, type MarketingAttribution } from '@commerce/db'
import { and, desc, eq, gte, inArray, ne, or, type SQL, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { emailKey, phoneKey } from '../payments/manual-unpaid'
import { AD_CLICK_WINDOW_MS, type AdClickTouch, liveAdClick, parseAdClickTouch } from './ad-click'

/**
 * The newest ad click of the last 7 days on another cart of this store carrying this email or
 * phone. Carts get a click only with a yes on the banner, so every one found was consented to.
 * One query over the store's carts touched in those 7 days (`cart_store_status_updated`).
 */
async function clickByContact(
  ctx: StoreContext,
  cartId: string,
  contact: { email: string | null | undefined; phone: string | null | undefined },
  now: Date,
): Promise<AdClickTouch | null> {
  const email = emailKey(contact.email)
  const phone = phoneKey(contact.phone)
  const same: SQL[] = []
  if (email) same.push(sql`lower(trim(${cart.email})) = ${email}`)
  if (phone) {
    same.push(sql`right(regexp_replace(${cart.phone}, '[^0-9]', '', 'g'), 10) = ${phone}`)
  }
  if (same.length === 0) return null
  const since = new Date(now.getTime() - AD_CLICK_WINDOW_MS)
  const clickedAt = sql<string>`${cart.attribution}->'adClick'->>'at'`
  const [row] = await ctx.tx
    .select({ attribution: cart.attribution })
    .from(cart)
    .where(
      and(
        eq(cart.storeId, ctx.storeId),
        inArray(cart.status, ['open', 'converted', 'abandoned']),
        gte(cart.updatedAt, since),
        ne(cart.id, cartId),
        // ISO times in UTC compare as text.
        sql`${clickedAt} >= ${since.toISOString()}`,
        or(...same),
      ),
    )
    .orderBy(desc(clickedAt))
    .limit(1)
  return liveAdClick(parseAdClickTouch(row?.attribution?.adClick), now)
}

/**
 * The attribution an order is placed with: the cart's, its ad click kept only while it is at most
 * 7 days old, and a click found by contact when the cart has none. `declined`: this browser said
 * no on the banner, so no click is kept or looked for.
 */
export async function orderAdClick(
  ctx: StoreContext,
  input: {
    cartId: string
    attribution: MarketingAttribution | null
    contact: { email: string | null | undefined; phone: string | null | undefined }
    declined: boolean
    now: Date
  },
): Promise<MarketingAttribution | null> {
  const { adClick: stored, ...touch } = input.attribution ?? {}
  const recorded = input.attribution ? (touch as MarketingAttribution) : null
  if (input.declined) return recorded
  const own = liveAdClick(parseAdClickTouch(stored), input.now)
  const found = own ? null : await clickByContact(ctx, input.cartId, input.contact, input.now)
  const adClick = own ?? (found ? { ...found, matchedBy: 'contact' as const } : null)
  if (!adClick) return recorded
  // No visit was recorded (no channel): the sale stays "not recorded" in every report.
  return JSON.parse(JSON.stringify({ ...touch, adClick })) as MarketingAttribution
}
