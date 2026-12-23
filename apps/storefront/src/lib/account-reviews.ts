import 'server-only'
import type { ShopperOrderDetail, StoreContext } from '@commerce/core'
import { variant } from '@commerce/db'
import { buyerReviews, MAX_REVIEW_PHOTOS, reviewsState } from '@commerce/plugin-reviews/server'
import { inArray } from 'drizzle-orm'

/*
 * "Leave a review" on the account order page, through the Reviews app: which items of a
 * delivered order can still be reviewed by this shopper and which they already reviewed.
 */

/** One item of the order as the review button needs it. */
export type OrderReviewItem = {
  lineId: string
  productId: string
  /** Stars of the review this shopper already wrote for the product; null when none yet. */
  reviewed: number | null
}

export type OrderReviews = {
  items: OrderReviewItem[]
  /** The most photos one review may carry (the app's own limit). */
  maxPhotos: number
}

/** Only a delivered order that was not cancelled can be reviewed from the account page. */
export function reviewableOrder(o: Pick<ShopperOrderDetail, 'status' | 'shipment'>): boolean {
  return o.status !== 'cancelled' && o.shipment === 'delivered'
}

/** Each bought variant's product, by variant id (lines carry the variant only). */
export async function orderLineProducts(
  ctx: StoreContext,
  variantIds: string[],
): Promise<Map<string, string>> {
  const ids = [...new Set(variantIds)]
  if (ids.length === 0) return new Map()
  const rows = await ctx.tx
    .select({ id: variant.id, productId: variant.productId })
    .from(variant)
    .where(inArray(variant.id, ids))
  return new Map(rows.map((r) => [r.id, r.productId]))
}

/**
 * The review state of each item on this order, or null when there is nothing to offer: the
 * Reviews app is not installed, or the order is not delivered (or was cancelled).
 */
export async function orderReviews(
  ctx: StoreContext,
  me: { id: string; email: string | null },
  o: ShopperOrderDetail,
): Promise<OrderReviews | null> {
  if (!reviewableOrder(o)) return null
  if (!(await reviewsState(ctx.tx, ctx.storeId)).installed) return null
  const products = await orderLineProducts(
    ctx,
    o.lines.map((l) => l.variantId),
  )
  const done = await buyerReviews(ctx.tx, {
    customerId: me.id,
    email: me.email ?? o.email,
    productIds: [...products.values()],
  })
  const items: OrderReviewItem[] = []
  for (const l of o.lines) {
    const productId = products.get(l.variantId)
    // An archived product has no page to show a review on: no button.
    if (!productId || (!l.productHandle && !done.has(productId))) continue
    items.push({ lineId: l.id, productId, reviewed: done.get(productId)?.rating ?? null })
  }
  return { items, maxPhotos: MAX_REVIEW_PHOTOS }
}
