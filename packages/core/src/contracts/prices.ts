/** SOURCE OF TRUTH: catalogRupeePrices — WHAT: a catalog's prices in rupees, as a contract's price list / WHY: catalogs change prices only for markets abroad and never at a rupee checkout (catalog-rules.ts); a contract reads the same catalog as a trade price list for draft orders staff make, so it works the price out here and checkout pricing stays untouched */
import { catalog, catalogPrice, product, variant } from '@commerce/db'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { DEFAULT_VARIANT_TITLE } from '../catalog/variants'
import type { StoreContext } from '../context'
import { chosenProducts } from '../markets/catalogs'
import type { ContractPrice } from './client'
import { ContractError } from './errors'

/** The most prices one contract holds. */
const PRICES_MAX = 2_000

/** The variant's name, or null for the single variant every simple product has. */
export const shownVariantTitle = (title: string | null): string | null =>
  !title || title === DEFAULT_VARIANT_TITLE || title === 'Default Title' ? null : title

/**
 * Each active product's price in the catalog: its fixed rupee price when it has one, else the
 * shop price with the catalog's percent change. `variantIds` limits it to those variants. Null
 * when the catalog is gone; products without any price are left out.
 */
export async function catalogRupeePrices(
  ctx: StoreContext,
  catalogId: string,
  opts: { variantIds?: string[] | undefined; activeOnly?: boolean | undefined } = {},
): Promise<{ id: string; name: string; prices: ContractPrice[] } | null> {
  const [list] = await ctx.tx.select().from(catalog).where(eq(catalog.id, catalogId))
  if (!list || (opts.activeOnly && list.status !== 'active')) return null
  if (opts.variantIds?.length === 0) return { id: list.id, name: list.name, prices: [] }
  const rows = await ctx.tx
    .select({
      variantId: variant.id,
      title: product.title,
      variantTitle: variant.title,
      sku: variant.sku,
      shopPaise: variant.pricePaise,
      fixedPaise: catalogPrice.amountMinor,
    })
    .from(variant)
    .innerJoin(product, eq(product.id, variant.productId))
    .leftJoin(
      catalogPrice,
      and(
        eq(catalogPrice.catalogId, list.id),
        eq(catalogPrice.variantId, variant.id),
        eq(catalogPrice.currency, 'INR'),
      ),
    )
    .where(
      and(
        eq(product.status, 'active'),
        eq(product.isSystemTest, false),
        list.scope === 'chosen' ? sql`${product.id} in ${chosenProducts(list.id)}` : undefined,
        opts.variantIds ? inArray(variant.id, opts.variantIds) : undefined,
      ),
    )
    .orderBy(asc(product.title), asc(variant.title), asc(variant.id))
    .limit(PRICES_MAX + 1)
  if (rows.length > PRICES_MAX) {
    throw new ContractError(
      'CONTRACT_INVALID',
      `The price list "${list.name}" has more than ${PRICES_MAX.toLocaleString('en-IN')} products. Pick a smaller one`,
      ctx.storeId,
    )
  }
  return {
    id: list.id,
    name: list.name,
    prices: rows.flatMap((r) => {
      const pricePaise =
        r.fixedPaise ??
        (r.shopPaise === null
          ? null
          : Math.round((r.shopPaise * (10_000 + list.priceAdjustmentBp)) / 10_000))
      if (pricePaise === null) return []
      return [
        {
          variantId: r.variantId,
          title: r.title,
          variantTitle: shownVariantTitle(r.variantTitle),
          sku: r.sku || null,
          pricePaise,
        },
      ]
    }),
  }
}
