/** SOURCE OF TRUTH: what an order line can be swapped to — WHAT: the product's other variants at the same price, by option (size, colour), with how many are free and which are sold out / WHY: the shopper's "Choose your new size" buttons and the staff's "Offer another size" tiles show the same choices, and the server checks a request against this same list */
import {
  inventoryLevel,
  orderLine,
  product,
  productOption,
  productOptionValue,
  purchaseOrder,
  purchaseOrderLine,
  variant,
  variantOptionValue,
} from '@commerce/db'
import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'

export type SwapVariant = {
  variantId: string
  title: string
  /** One value per option, in the product's option order: ["XL", "Black"]. */
  values: string[]
  /** Units free to send; null when the shop does not count this item's stock. */
  free: number | null
  soldOut: boolean
  /** The one the customer already has. */
  current: boolean
}
export type SwapChoices = { lineId: string; options: string[]; variants: SwapVariant[] }

/**
 * Per order line: the variants of the same product the customer can swap to, the current one
 * included and marked. Only variants that cost the same as the current one: a swap with a price
 * difference is not offered yet. A line with nothing to swap to is left out.
 */
export async function swapChoices(
  ctx: StoreContext,
  orderId: string,
): Promise<Map<string, SwapChoices>> {
  const lines = await ctx.tx
    .select({
      id: orderLine.id,
      variantId: orderLine.variantId,
      productId: variant.productId,
      pricePaise: variant.pricePaise,
    })
    .from(orderLine)
    .innerJoin(variant, eq(variant.id, orderLine.variantId))
    .innerJoin(product, eq(product.id, variant.productId))
    .where(
      and(
        eq(orderLine.orderId, orderId),
        eq(orderLine.giftCard, false),
        eq(product.status, 'active'),
      ),
    )
  const productIds = [...new Set(lines.map((l) => l.productId))]
  if (productIds.length === 0) return new Map()
  const [variants, options, values] = await Promise.all([
    ctx.tx
      .select({
        id: variant.id,
        productId: variant.productId,
        title: variant.title,
        pricePaise: variant.pricePaise,
        track: variant.trackInventory,
        free: sql<number>`coalesce((select sum(l.on_hand - l.reserved) from ${inventoryLevel} l where l.variant_id = "variant"."id"), 0)::int`,
      })
      .from(variant)
      .where(and(inArray(variant.productId, productIds), isNull(variant.archivedAt)))
      .orderBy(asc(variant.position)),
    ctx.tx
      .select({
        id: productOption.id,
        productId: productOption.productId,
        name: productOption.name,
      })
      .from(productOption)
      .where(inArray(productOption.productId, productIds))
      .orderBy(asc(productOption.position)),
    ctx.tx
      .select({
        variantId: variantOptionValue.variantId,
        optionId: productOptionValue.optionId,
        value: productOptionValue.value,
      })
      .from(variantOptionValue)
      .innerJoin(productOptionValue, eq(productOptionValue.id, variantOptionValue.optionValueId))
      .innerJoin(variant, eq(variant.id, variantOptionValue.variantId))
      .where(inArray(variant.productId, productIds)),
  ])
  const out = new Map<string, SwapChoices>()
  for (const l of lines) {
    const own = options.filter((o) => o.productId === l.productId)
    const list = variants
      .filter((v) => v.productId === l.productId)
      .filter(
        (v) => v.id === l.variantId || (v.pricePaise !== null && v.pricePaise === l.pricePaise),
      )
      .map((v) => {
        const free = v.track ? Math.max(0, Number(v.free)) : null
        const named = own.map(
          (o) => values.find((x) => x.variantId === v.id && x.optionId === o.id)?.value ?? '',
        )
        return {
          variantId: v.id,
          title: v.title,
          values: named.some(Boolean) ? named : [v.title],
          free,
          soldOut: free === 0,
          current: v.id === l.variantId,
        }
      })
    if (!list.some((v) => !v.current)) continue
    out.set(l.id, { lineId: l.id, options: own.map((o) => o.name), variants: list })
  }
  return out
}

/** The soonest date more of a variant is due, from purchase orders on their way (`YYYY-MM-DD`). */
export async function expectedOn(ctx: StoreContext, variantId: string): Promise<string | null> {
  const [row] = await ctx.tx
    .select({ at: sql<string | null>`to_char(min(${purchaseOrder.expectedAt}), 'YYYY-MM-DD')` })
    .from(purchaseOrderLine)
    .innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseOrderLine.purchaseOrderId))
    .where(
      and(
        eq(purchaseOrder.storeId, ctx.storeId),
        eq(purchaseOrderLine.variantId, variantId),
        inArray(purchaseOrder.status, ['ordered', 'partially_received']),
        isNotNull(purchaseOrder.expectedAt),
        sql`${purchaseOrderLine.quantity} > ${purchaseOrderLine.received}`,
      ),
    )
  return row?.at ?? null
}
