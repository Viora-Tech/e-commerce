/** SOURCE OF TRUTH: the stock an exchange holds — WHAT: keep the wanted item off sale while the old one travels back, for the store's hold days; give it back when they are over, the request is declined, or the item is sent / WHY: two customers must never be promised the same last size, and held units must never be counted twice with an order: the hold uses the same reserve and release as a draft's "reserve items" (order/draft-reserve.ts), never a second order */
import { address, order, returnRequest, returnRequestLine } from '@commerce/db'
import { and, eq, isNotNull, isNull, lt, ne, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { previewRoute, releaseReserved, routeAndReserve } from '../order/routing-service'

type Held = { variantId: string; locationId: string; quantity: number }[]
type HoldRow = { id: string; orderId: string; addressId: string | null; heldStock: Held | null }

const DAY_MS = 86_400_000

/** When a hold of `days` started now runs out. */
export const holdUntil = (days: number, now = new Date()) => new Date(now.getTime() + days * DAY_MS)

/** The state the new item ships to: the address the customer picked, else the order's. */
export async function shipToState(
  ctx: StoreContext,
  r: { orderId: string; addressId: string | null },
): Promise<string | null> {
  const [row] = await ctx.tx
    .select({ stateCode: address.stateCode, country: address.country })
    .from(order)
    .innerJoin(
      address,
      eq(address.id, sql`coalesce(${r.addressId}::uuid, ${order.shippingAddressId})`),
    )
    .where(eq(order.id, r.orderId))
  return row && row.country === 'IN' ? row.stateCode : null
}

/** The new items an exchange asks for. */
async function wantedLines(ctx: StoreContext, returnId: string) {
  const rows = await ctx.tx
    .select({
      key: returnRequestLine.id,
      variantId: returnRequestLine.exchangeVariantId,
      quantity: returnRequestLine.quantity,
    })
    .from(returnRequestLine)
    .where(eq(returnRequestLine.returnRequestId, returnId))
  return rows.flatMap((r) =>
    r.variantId
      ? // Never sold past stock: an exchange is for an item on the shelf, not a pre-order.
        [
          {
            key: r.key,
            variantId: r.variantId,
            quantity: r.quantity,
            giftCard: false,
            preorder: null,
          },
        ]
      : [],
  )
}

/** Give back what a request holds. `heldUntil` stays, so staff can read when the hold ended. */
export async function releaseExchangeHold(ctx: StoreContext, r: Pick<HoldRow, 'id' | 'heldStock'>) {
  if (r.heldStock === null) return false
  if (r.heldStock.length) await releaseReserved(ctx, r.heldStock)
  await ctx.tx.update(returnRequest).set({ heldStock: null }).where(eq(returnRequest.id, r.id))
  return true
}

/**
 * Hold the wanted items until `until`. A hold already there is replaced. Throws OutOfStock when
 * the last one has gone, and then nothing is held. The caller holds the request's row lock.
 */
export async function holdExchangeStock(
  ctx: StoreContext,
  r: HoldRow,
  until: Date,
  variant?: { variantId: string } | undefined,
): Promise<void> {
  await releaseExchangeHold(ctx, r)
  const lines = (await wantedLines(ctx, r.id)).map((l) => ({
    ...l,
    variantId: variant?.variantId ?? l.variantId,
  }))
  const { reserved } = await routeAndReserve(ctx, { lines, buyerState: await shipToState(ctx, r) })
  await ctx.tx
    .update(returnRequest)
    .set({ heldStock: reserved, heldUntil: until, updatedAt: new Date() })
    .where(eq(returnRequest.id, r.id))
}

/**
 * Units of a variant other customers asked to swap to and staff have not decided on yet: asked
 * for, but not held. The next request counts them, so the last one is promised once.
 */
export async function askedForUnits(ctx: StoreContext, variantId: string): Promise<number> {
  const [row] = await ctx.tx
    .select({ units: sql<number>`coalesce(sum(${returnRequestLine.quantity}), 0)::int` })
    .from(returnRequestLine)
    .innerJoin(returnRequest, eq(returnRequest.id, returnRequestLine.returnRequestId))
    .where(
      and(
        eq(returnRequest.storeId, ctx.storeId),
        eq(returnRequest.kind, 'exchange'),
        eq(returnRequest.status, 'requested'),
        isNull(returnRequest.heldStock),
        isNull(returnRequest.offer),
        eq(returnRequestLine.exchangeVariantId, variantId),
      ),
    )
  return Number(row?.units ?? 0)
}

/**
 * Whether a customer may ask for `quantity` of this variant now. Takes the variant's lock first,
 * so two people asking for the last one at the same moment queue: the second sees the first's
 * request and is told it is sold out.
 */
export async function canAskFor(
  ctx: StoreContext,
  input: { variantId: string; quantity: number; buyerState: string | null },
): Promise<boolean> {
  await ctx.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`exchange_variant:${input.variantId}`}, 0))`,
  )
  const quantity = input.quantity + (await askedForUnits(ctx, input.variantId))
  const route = await previewRoute(ctx, {
    lines: [{ key: 'new', variantId: input.variantId, quantity, giftCard: false, preorder: null }],
    buyerState: input.buyerState,
  })
  return route.kind === 'routed'
}

/** Whether this item can be sent to the customer from stock right now; nothing is held. */
export async function canSendNow(
  ctx: StoreContext,
  r: { orderId: string; addressId: string | null },
  variantId: string,
  quantity: number,
): Promise<boolean> {
  const route = await previewRoute(ctx, {
    lines: [{ key: 'new', variantId, quantity, giftCard: false, preorder: null }],
    buyerState: await shipToState(ctx, r),
  })
  return route.kind === 'routed'
}

/** The worker's sweep: held items whose days are over (or whose request is closed) go back on sale. */
export async function releaseExpiredExchangeHolds(ctx: StoreContext, now = new Date()) {
  const rows = await ctx.tx
    .select({ id: returnRequest.id, heldStock: returnRequest.heldStock })
    .from(returnRequest)
    .where(
      and(
        eq(returnRequest.storeId, ctx.storeId),
        ne(returnRequest.kind, 'rto'),
        isNotNull(returnRequest.heldStock),
        lt(returnRequest.heldUntil, now),
      ),
    )
    .for('update')
  for (const row of rows) await releaseExchangeHold(ctx, row)
  return rows.length
}
