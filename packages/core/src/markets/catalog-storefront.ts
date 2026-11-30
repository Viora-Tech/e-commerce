/** SOURCE OF TRUTH: storeMarketCatalogs, unsoldInMarket, MarketCatalog
 * WHAT:  The storefront's half of Markets › Catalogs: each market's active catalog (which
 *        products it sells, its percent, fixed prices and their compare-at prices, and whether
 *        compare-at prices show), and the cart and checkout's "not sold in this market" check.
 * WHY:   Prices are worked out on the server only: the storefront prices every page, cart and
 *        checkout summary from this read, never from anything the browser sends.
 * WHERE: `storeMarketPricing` (rates.ts), the storefront's `marketCatalogFor`, addToCart,
 *        placeOrder.
 */
import { catalog, catalogPrice, type Db, market, product, type StoreTx } from '@commerce/db'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { CatalogPricing } from './catalog-rules'
import { chosenProducts } from './catalogs'

/** What one market's active catalog does on the storefront. */
export type MarketCatalog = {
  catalogId: string
  /** Sells chosen products only: listings hide the rest, the cart and checkout refuse them. */
  chosen: boolean
  pricing: CatalogPricing
}

/**
 * Each market's active catalog by market id (read under the store's RLS); markets without
 * one, or with a draft, are absent. Fixed prices are kept only in the market's own currency.
 */
export async function storeMarketCatalogs(tx: Db | StoreTx): Promise<Map<string, MarketCatalog>> {
  const rows = await tx
    .select({
      marketId: market.id,
      currency: market.currency,
      catalogId: catalog.id,
      scope: catalog.scope,
      adjustmentBp: catalog.priceAdjustmentBp,
      includeCompareAt: catalog.includeCompareAt,
    })
    .from(market)
    .innerJoin(catalog, eq(catalog.id, market.catalogId))
    .where(eq(catalog.status, 'active'))
  if (rows.length === 0) return new Map()
  const prices = await tx
    .select({
      catalogId: catalogPrice.catalogId,
      variantId: catalogPrice.variantId,
      currency: catalogPrice.currency,
      amountMinor: catalogPrice.amountMinor,
      compareAtMinor: catalogPrice.compareAtMinor,
    })
    .from(catalogPrice)
    .where(
      inArray(
        catalogPrice.catalogId,
        rows.map((r) => r.catalogId),
      ),
    )
  return new Map(
    rows.map((r) => {
      const own = prices.filter((p) => p.catalogId === r.catalogId && p.currency === r.currency)
      return [
        r.marketId,
        {
          catalogId: r.catalogId,
          chosen: r.scope === 'chosen',
          pricing: {
            adjustmentBp: r.adjustmentBp,
            includeCompareAt: r.includeCompareAt,
            fixedMinor: Object.fromEntries(own.map((p) => [p.variantId, p.amountMinor])),
            compareAtMinor: Object.fromEntries(
              own.flatMap((p) =>
                p.compareAtMinor === null ? [] : [[p.variantId, p.compareAtMinor] as const],
              ),
            ),
          },
        },
      ]
    }),
  )
}

/**
 * Of these products, the ones the market's catalog does not sell: none without a market, a
 * catalog, or when its catalog is a draft or sells everything. The cart and checkout refuse them.
 */
export async function unsoldInMarket(
  tx: StoreTx,
  marketId: string | null | undefined,
  productIds: string[],
): Promise<string[]> {
  if (!marketId || productIds.length === 0) return []
  const [m] = await tx
    .select({ catalogId: catalog.id })
    .from(market)
    .innerJoin(catalog, eq(catalog.id, market.catalogId))
    .where(and(eq(market.id, marketId), eq(catalog.status, 'active'), eq(catalog.scope, 'chosen')))
  if (!m) return []
  const wanted = [...new Set(productIds)]
  const sold = await tx
    .select({ id: product.id })
    .from(product)
    .where(and(inArray(product.id, wanted), sql`${product.id} in ${chosenProducts(m.catalogId)}`))
  const ok = new Set(sold.map((r) => r.id))
  return wanted.filter((id) => !ok.has(id))
}
