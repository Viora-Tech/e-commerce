/** SOURCE OF TRUTH: "Lowest price in the last 30 days" — WHAT: each variant's lowest price in the 30 days before its current price began (`variant_lowest_prior_price`, migration 0330, from the `variant_price_history` rows a trigger writes) and `withLowestPrices`, which adds it to the product page's variants only while the store's `pricing.lowestPrice30Days` is on / WHY: the EU Omnibus rule's "prior price" beside a sale price; off by default until the merchant's CA confirms (owner, 29 Dec 2026) */
import type { StoreTx } from '@commerce/db'
import { sql } from 'drizzle-orm'
import { parsePreferences } from '../online-store/preferences'

/** The store's switch (Preferences > Sale prices), from `store.preferences` as stored. */
export function lowestPriceShown(rawPreferences: unknown): boolean {
  return parsePreferences(rawPreferences).pricing.lowestPrice30Days
}

/**
 * Each variant's lowest price in the 30 days before its current price began, by id. A variant
 * whose earlier prices are unknown (no change since 0330) is left out.
 */
export async function lowestPriorPrices(
  tx: StoreTx,
  variantIds: readonly string[],
): Promise<Map<string, number>> {
  const ids = [...new Set(variantIds)]
  if (!ids.length) return new Map()
  const rows = await tx.execute<{ id: string; lowest: number | null }>(sql`
    select v.id::text as id, variant_lowest_prior_price(v.id) as lowest
    from unnest(string_to_array(${ids.join(',')}, ',')::uuid[]) as v(id)
  `)
  const out = new Map<string, number>()
  for (const r of rows) if (r.lowest != null) out.set(r.id, Number(r.lowest))
  return out
}

/**
 * The product with `lowest30dPaise` on each variant that has one, when the switch is on; the
 * product as it was otherwise (no query).
 */
export async function withLowestPrices<
  P extends { variants: readonly { id: string; lowest30dPaise?: number | null | undefined }[] },
>(tx: StoreTx, product: P, rawPreferences: unknown): Promise<P> {
  if (!lowestPriceShown(rawPreferences)) return product
  const lowest = await lowestPriorPrices(
    tx,
    product.variants.map((v) => v.id),
  )
  return {
    ...product,
    variants: product.variants.map((v) => ({ ...v, lowest30dPaise: lowest.get(v.id) ?? null })),
  } as P
}
