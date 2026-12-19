/** SOURCE OF TRUTH: the post-purchase offer — WHAT: what the order page offers after checkout (`postPurchaseView`) and the one-tap "Add to my order" (`addPostPurchaseItem`): under the order's row lock it re-checks the order may still take it, prices the item on the server, records the add once per order and item, then adds the line through the staff order edit (`editOrder`: stock held, totals and GST worked out again, the cash on delivery amount moved to the new total, the shopper told) / WHY: a shopper can add to an order already placed without a second checkout, and the order's money moves only through the code staff edits use */
import type { PostPurchaseData, PostPurchaseItem } from '@commerce/blocks/cart-upsell'
import { cartUpsellEvent, order, orderLine, type StoreTx, store, variant } from '@commerce/db'
import { and, eq } from 'drizzle-orm'
import { parseCheckoutSettings } from '../checkout/settings'
import type { StoreContext } from '../context'
import { pickedRecommendationIdsFor } from '../discovery/recommendations'
import { CommerceError } from '../errors'
import { editOrder } from '../order/edit'
import { OrderEditSchema } from '../order/edit-plan'
import type { DrawerArm } from './ab'
import { recordCartUpsellEvents } from './events'
import type { CartPostPurchase } from './offer-schemas'
import { offerUnitPrice, type PostPurchaseRefusal, postPurchaseRefusal } from './offers'
import { productCards } from './product-cards'

/** Who the order timeline says made the change. */
const POST_PURCHASE_AUTHOR = 'Customer (post-purchase offer)'

export class PostPurchaseRefused extends CommerceError {
  readonly reason: PostPurchaseRefusal | 'not_offered' | 'over_cod_limit'
  constructor(reason: PostPurchaseRefused['reason']) {
    super('POST_PURCHASE_REFUSED', `This offer is no longer open (${reason})`)
    this.reason = reason
  }
}

type OrderRow = typeof order.$inferSelect

/** The products on offer for this order: the merchant's list, else complementary picks. */
async function offeredProductIds(
  tx: StoreTx,
  pp: CartPostPurchase,
  orderId: string,
): Promise<string[]> {
  const lines = await tx
    .select({ productId: variant.productId })
    .from(orderLine)
    .innerJoin(variant, eq(variant.id, orderLine.variantId))
    .where(eq(orderLine.orderId, orderId))
  const inOrder = new Set(lines.map((l) => l.productId))
  let ids = pp.productIds
  if (ids.length === 0) {
    const picks: string[] = []
    for (const pid of [...inOrder].slice(0, 4)) {
      picks.push(...(await pickedRecommendationIdsFor(tx, pid, 'complementary')))
    }
    ids = picks
  }
  return [...new Set(ids)].filter((id) => !inOrder.has(id)).slice(0, 3)
}

/**
 * The offer's items, priced on the server at the offer price. In stock only, never a pre-order:
 * the one-tap add goes through the order edit, which holds real stock and knows no pre-orders.
 */
async function offerItems(
  ctx: StoreContext,
  pp: CartPostPurchase,
  orderId: string,
): Promise<PostPurchaseItem[]> {
  const cards = await productCards(ctx, await offeredProductIds(ctx.tx, pp, orderId))
  return cards.flatMap((c) => {
    const variants = c.variants
      .filter((v) => v.available)
      .map((v) => ({ ...v, offerPaise: offerUnitPrice(v.pricePaise, pp.discount) }))
    return variants.length > 0
      ? [
          {
            productId: c.productId,
            handle: c.handle,
            title: c.title,
            imageUrl: c.imageUrl,
            variants,
          },
        ]
      : []
  })
}

/** The order page's offer, or null when this order cannot take one (or there is nothing to offer). */
export async function postPurchaseView(
  ctx: StoreContext,
  pp: CartPostPurchase,
  o: OrderRow,
  now = new Date(),
): Promise<PostPurchaseData | null> {
  const added = await ctx.tx
    .select({ variantId: cartUpsellEvent.variantId })
    .from(cartUpsellEvent)
    .where(and(eq(cartUpsellEvent.orderId, o.id), eq(cartUpsellEvent.kind, 'post_purchase_add')))
  const addedIds = added.flatMap((a) => (a.variantId ? [a.variantId] : []))
  // Once something was added the page keeps showing it as added, even after the window.
  if (postPurchaseRefusal(pp, o, now) && addedIds.length === 0) return null
  const items = await offerItems(ctx, pp, o.id)
  if (items.length === 0 && addedIds.length === 0) return null
  return {
    title: pp.title,
    body: pp.body,
    buttonText: pp.buttonText,
    open: postPurchaseRefusal(pp, o, now) === null,
    endsAt: new Date(o.placedAt.getTime() + pp.windowMinutes * 60_000).toISOString(),
    items,
    addedVariantIds: addedIds,
  }
}

export type PostPurchaseAdded = { added: boolean; totalPaise: number }

/**
 * Add one unit of `variantId` to the order at the offer price. Runs in the caller's
 * transaction: the order row is locked first and every rule re-checked under the lock; a repeat
 * tap (the same item twice) adds nothing; any refusal (stock, the order moved on) leaves the
 * order as it was.
 */
export async function addPostPurchaseItem(
  ctx: StoreContext,
  pp: CartPostPurchase,
  input: { orderId: string; variantId: string; drawerId?: string | null; arm?: DrawerArm },
  now = new Date(),
): Promise<PostPurchaseAdded> {
  const [o] = await ctx.tx.select().from(order).where(eq(order.id, input.orderId)).for('update')
  if (!o) throw new PostPurchaseRefused('not_offered')
  // A repeat or parallel tap (it waited for the lock): already added, nothing more to do.
  const [done] = await ctx.tx
    .select({ id: cartUpsellEvent.id })
    .from(cartUpsellEvent)
    .where(
      and(
        eq(cartUpsellEvent.orderId, o.id),
        eq(cartUpsellEvent.variantId, input.variantId),
        eq(cartUpsellEvent.kind, 'post_purchase_add'),
      ),
    )
  if (done) return { added: false, totalPaise: o.totalPaise }
  const refusal = postPurchaseRefusal(pp, o, now)
  if (refusal) throw new PostPurchaseRefused(refusal)
  const items = await offerItems(ctx, pp, o.id)
  const item = items.find((i) => i.variants.some((v) => v.id === input.variantId))
  const v = item?.variants.find((x) => x.id === input.variantId)
  if (!item || !v) throw new PostPurchaseRefused('not_offered')
  // The store's cash on delivery limit holds for the order as it would be (before the COD fee).
  const [s] = await ctx.tx
    .select({ preferences: store.preferences })
    .from(store)
    .where(eq(store.id, ctx.storeId))
  const limit = parseCheckoutSettings(s?.preferences).cod.maxOrderPaise
  if (limit > 0 && o.totalPaise - o.paymentAdjustmentPaise + v.offerPaise > limit) {
    throw new PostPurchaseRefused('over_cod_limit')
  }
  const written = await recordCartUpsellEvents(ctx.tx, ctx.storeId, [
    {
      kind: 'post_purchase_add',
      source: 'post_purchase',
      drawerId: input.drawerId ?? null,
      arm: input.arm,
      orderId: o.id,
      cartId: o.cartId,
      productId: item.productId,
      variantId: v.id,
      quantity: 1,
      amountPaise: v.offerPaise,
    },
  ])
  if (written === 0) return { added: false, totalPaise: o.totalPaise }
  const result = await editOrder(
    ctx,
    OrderEditSchema.parse({
      orderId: o.id,
      add: [{ variantId: v.id, quantity: 1, unitPricePaise: v.offerPaise }],
    }),
    {
      refund: 'none',
      requestPayment: false,
      notifyCustomer: true,
      note: 'Added by the customer from the order page (post-purchase offer).',
      author: POST_PURCHASE_AUTHOR,
    },
    [],
  )
  return { added: true, totalPaise: result.order.totalPaise }
}
