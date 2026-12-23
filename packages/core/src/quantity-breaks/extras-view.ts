/** SOURCE OF TRUTH: Quantity breaks gifts and add-ons, as shown — WHAT: the gift and add-on products' names, prices and stock for the admin's cards (`extraProductFacts`) and for the product page (`dealExtrasView`: each tier's gift with its in-stock colours, each add-on at its deal price) / WHY: the page only offers what the server would give; out of stock a gift reads "Gift out of stock" and the deal still works */
import type { BreakExtras } from '@commerce/blocks/quantity-breaks'
import { product, sellableStock, variant } from '@commerce/db'
import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { addonUnitPrice } from './extras'
import type { DealAddon, DealGift } from './schemas'

type VariantRow = {
  id: string
  productId: string
  productTitle: string
  title: string
  pricePaise: number | null
  hidden: boolean
  free: number | null
}

/** Every priced, shown variant of the products, in their own order. */
async function variantsOf(ctx: StoreContext, productIds: string[]): Promise<VariantRow[]> {
  if (productIds.length === 0) return []
  return ctx.tx
    .select({
      id: variant.id,
      productId: variant.productId,
      productTitle: product.title,
      title: variant.title,
      pricePaise: variant.pricePaise,
      hidden: variant.hiddenOnStore,
      free: sql<number | null>`case when ${variant.trackInventory} and not ${product.isGiftCard}
        then greatest(0, coalesce(${sellableStock.onHand}, 0) - coalesce(${sellableStock.reserved}, 0)) end`,
    })
    .from(variant)
    .innerJoin(product, eq(product.id, variant.productId))
    .leftJoin(sellableStock, eq(sellableStock.variantId, variant.id))
    .where(and(inArray(variant.productId, [...new Set(productIds)]), isNotNull(variant.pricePaise)))
    .orderBy(asc(variant.position))
}

export type ExtraProductFact = {
  id: string
  title: string
  /** The lowest variant price. */
  pricePaise: number
  /** Units in stock over its variants; null: not tracked. */
  stock: number | null
}

/** The picked gift and add-on products, for the admin's cards. */
export async function extraProductFacts(
  ctx: StoreContext,
  ids: string[],
): Promise<ExtraProductFact[]> {
  const rows = (await variantsOf(ctx, ids)).filter((r) => !r.hidden)
  return ids.flatMap((id) => {
    const mine = rows.filter((r) => r.productId === id)
    const first = mine[0]
    if (!first) return []
    const tracked = mine.every((r) => r.free !== null)
    return [
      {
        id,
        title: first.productTitle,
        pricePaise: Math.min(...mine.map((r) => r.pricePaise ?? 0)),
        stock: tracked ? mine.reduce((n, r) => n + (r.free ?? 0), 0) : null,
      },
    ]
  })
}

const inStock = (r: VariantRow, n: number) => !r.hidden && (r.free === null || r.free >= n)

/** A deal's gifts and add-ons as the product page offers them; null when it has neither. */
export async function dealExtrasView(
  ctx: StoreContext,
  gift: DealGift | null,
  addon: DealAddon | null,
): Promise<BreakExtras | null> {
  const gifts = gift?.enabled ? gift.tiers : []
  const addons = addon?.enabled ? addon.items : []
  if (gifts.length === 0 && addons.length === 0) return null
  const rows = await variantsOf(ctx, [
    ...gifts.map((g) => g.productId),
    ...addons.map((a) => a.productId),
  ])
  const of = (productId: string) => rows.filter((r) => r.productId === productId)
  return {
    gifts: gifts.flatMap((g) => {
      const mine = of(g.productId)
      const first = mine[0]
      if (!first) return []
      return [
        {
          quantity: g.quantity,
          productId: g.productId,
          title: first.productTitle,
          worthPaise: (first.pricePaise ?? 0) * g.count,
          count: g.count,
          variants: mine
            .filter((r) => inStock(r, g.count))
            .map((r) => ({ id: r.id, title: r.title })),
        },
      ]
    }),
    showLocked: gift?.showLocked ?? false,
    giftLine: gift?.line ?? '',
    giftTag: gift?.tag ?? '',
    addons: addons.flatMap((a) => {
      // The add-on's first variant that can be sold now.
      const r = of(a.productId).find((x) => inStock(x, 1))
      if (!r || r.pricePaise == null) return []
      return [
        {
          productId: a.productId,
          variantId: r.id,
          title: r.productTitle,
          pricePaise: r.pricePaise,
          dealPricePaise: addonUnitPrice(a, r.pricePaise),
        },
      ]
    }),
    addonFrom: addon?.fromQuantity ?? null,
    addonTitle: addon?.title ?? '',
    addonLine: addon?.line ?? '',
    addonTag: addon?.tag ?? '',
  }
}
