/** SOURCE OF TRUTH: Suggested markets — WHAT: the countries shoppers came from most (their carts' `country_code`, last 90 days) that no market sells to yet / WHY: the Markets list offers "Create United States Market" from real traffic, as Shopify does; routers must not read tables */
import { cart, marketRegion, type StoreTx } from '@commerce/db'
import { and, desc, eq, gte, isNotNull, notInArray, sql } from 'drizzle-orm'

/** How far back carts count, and how many suggestions the list shows at most. */
const DAYS = 90
const MAX = 2

/** The store's busiest countries with no market yet, most carts first (ISO codes, upper case). */
export async function suggestedMarketCountries(tx: StoreTx, storeId: string): Promise<string[]> {
  const covered = tx
    .select({ code: marketRegion.countryCode })
    .from(marketRegion)
    .where(eq(marketRegion.storeId, storeId))
  const since = new Date(Date.now() - DAYS * 86_400_000)
  const rows = await tx
    .select({ code: cart.countryCode, carts: sql<number>`count(*)::int` })
    .from(cart)
    .where(
      and(
        eq(cart.storeId, storeId),
        gte(cart.createdAt, since),
        isNotNull(cart.countryCode),
        notInArray(cart.countryCode, covered),
      ),
    )
    .groupBy(cart.countryCode)
    .orderBy(desc(sql`count(*)`))
    .limit(MAX)
  return rows.flatMap((r) => (r.code && /^[A-Z]{2}$/i.test(r.code) ? [r.code.toUpperCase()] : []))
}
