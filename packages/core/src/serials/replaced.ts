/** SOURCE OF TRUTH: markUnitsReplaced, linkReplacementUnits, undoReplacedUnits
 * WHAT:  The faulty unit and the new one: the old unit becomes `replaced` when its replacement is
 *        made, and `replaced_by_id` points at the new unit once that one is packed.
 * WHY:   "Replaces 00112" must hold whichever comes first, the link or the packing, so both call
 *        `linkReplacementUnits`. With several units on the old order and no way to tell which one
 *        is faulty, nothing is guessed: the units stay as they are until staff say.
 * WHERE: order/replacement.ts (Mark as replacement), returns/replacement-order.ts, serials/pack.ts.
 */
import { orderLine, returnRequest, serialUnit, variant } from '@commerce/db'
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { replacementBefore } from '../order/replacement-links'
import { addEvents, type SerialUnitRow } from './units'

/** Units of an order that a customer had; one put back in stock is nobody's any more. */
const heldUnits = (ctx: StoreContext, orderId: string) =>
  ctx.tx
    .select()
    .from(serialUnit)
    .where(
      and(
        eq(serialUnit.storeId, ctx.storeId),
        eq(serialUnit.orderId, orderId),
        inArray(serialUnit.status, ['sold', 'returned']),
      ),
    )
    .orderBy(serialUnit.id)
    .for('update')

/** Not the unit of a claim that sent its own new order. */
const notOfAnotherClaim = (newOrderId: string) =>
  sql`not exists (select 1 from return_request rr where rr.id = ${serialUnit.returnRequestId} and rr.exchange_order_id <> ${newOrderId})`

/** Units of each product on an order. */
async function unitsPerProduct(ctx: StoreContext, orderId: string): Promise<Map<string, number>> {
  const rows = await ctx.tx
    .select({ id: variant.productId, n: sql<number>`sum(${orderLine.quantity})::int` })
    .from(orderLine)
    .innerJoin(variant, eq(variant.id, orderLine.variantId))
    .where(eq(orderLine.orderId, orderId))
    .groupBy(variant.productId)
  return new Map(rows.map((r) => [r.id, r.n]))
}

/**
 * "Mark as replacement": every unit of a product on the old order is replaced when the new order
 * carries at least as many of that product; fewer, and which one is faulty is not known.
 */
async function replacedByOrder(ctx: StoreContext, oldId: string, newId: string) {
  const held = await heldUnits(ctx, oldId)
  if (held.length === 0) return []
  const [before, after, products] = await Promise.all([
    unitsPerProduct(ctx, oldId),
    unitsPerProduct(ctx, newId),
    productsOf(ctx, held),
  ])
  return held.filter((u) => {
    const product = products.get(u.variantId) ?? ''
    const had = before.get(product)
    return had !== undefined && had <= (after.get(product) ?? 0)
  })
}

async function productsOf(
  ctx: StoreContext,
  units: readonly SerialUnitRow[],
): Promise<Map<string, string>> {
  if (units.length === 0) return new Map()
  const rows = await ctx.tx
    .select({ id: variant.id, productId: variant.productId })
    .from(variant)
    .where(
      inArray(
        variant.id,
        units.map((u) => u.variantId),
      ),
    )
  return new Map(rows.map((r) => [r.id, r.productId]))
}

/**
 * The new item of an order is on its way: the old units are `replaced`. `units` names them (a
 * return or a claim knows its own); without it they are worked out from the two orders.
 */
export async function markUnitsReplaced(
  ctx: StoreContext,
  input: {
    oldOrderId: string
    newOrderId: string
    units?: readonly SerialUnitRow[] | undefined
    returnRequestId?: string | undefined
    author: string | null
  },
): Promise<void> {
  const units = input.units ?? (await replacedByOrder(ctx, input.oldOrderId, input.newOrderId))
  if (units.length > 0) {
    await ctx.tx
      .update(serialUnit)
      .set({
        status: 'replaced',
        ...(input.returnRequestId ? { returnRequestId: input.returnRequestId } : {}),
        updatedAt: new Date(),
      })
      .where(
        inArray(
          serialUnit.id,
          units.map((u) => u.id),
        ),
      )
    await addEvents(
      ctx,
      units.map((u) => ({
        serialUnitId: u.id,
        kind: 'replaced' as const,
        orderId: input.newOrderId,
        returnRequestId: input.returnRequestId ?? null,
        author: input.author,
      })),
    )
  }
  await linkReplacementUnits(ctx, input.newOrderId)
}

/**
 * Points each replaced unit still waiting at a new unit packed in the order sent for it, the same
 * variant first, then the same product (a swapped colour). Safe to run again.
 */
export async function linkReplacementUnits(ctx: StoreContext, newOrderId: string): Promise<void> {
  const link = await replacementBefore(ctx, newOrderId)
  if (!link) return
  const [request] = await ctx.tx
    .select({ id: returnRequest.id })
    .from(returnRequest)
    .where(eq(returnRequest.exchangeOrderId, newOrderId))
    .limit(1)
  const waiting = await ctx.tx
    .select()
    .from(serialUnit)
    .where(
      and(
        eq(serialUnit.storeId, ctx.storeId),
        eq(serialUnit.orderId, link.replacesOrderId),
        eq(serialUnit.status, 'replaced'),
        isNull(serialUnit.replacedById),
        // Two claims on one order: each new order takes the unit of its own claim.
        request ? eq(serialUnit.returnRequestId, request.id) : notOfAnotherClaim(newOrderId),
      ),
    )
    .orderBy(serialUnit.id)
    .for('update')
  if (waiting.length === 0) return
  const sent = await ctx.tx
    .select()
    .from(serialUnit)
    .where(
      and(
        eq(serialUnit.storeId, ctx.storeId),
        eq(serialUnit.orderId, newOrderId),
        ne(serialUnit.status, 'in_stock'),
        sql`not exists (select 1 from serial_unit o where o.replaced_by_id = ${serialUnit.id})`,
      ),
    )
    .orderBy(asc(serialUnit.soldAt), asc(serialUnit.id))
  const products = await productsOf(ctx, [...waiting, ...sent])
  const free = [...sent]
  for (const old of waiting) {
    const at =
      [
        free.findIndex((u) => u.variantId === old.variantId),
        free.findIndex((u) => products.get(u.variantId) === products.get(old.variantId)),
      ].find((i) => i >= 0) ?? -1
    const [unit] = at >= 0 ? free.splice(at, 1) : []
    if (!unit) continue
    await ctx.tx
      .update(serialUnit)
      .set({ replacedById: unit.id, updatedAt: new Date() })
      .where(eq(serialUnit.id, old.id))
  }
}

/** "Remove replacement link": units marked by that link are the customer's again. */
export async function undoReplacedUnits(
  ctx: StoreContext,
  input: { oldOrderId: string; newOrderId: string; author: string | null },
): Promise<void> {
  // An exchange made from a return still replaces the old order without the saved link.
  if ((await replacementBefore(ctx, input.newOrderId))?.replacesOrderId === input.oldOrderId) return
  const undone = await ctx.tx
    .update(serialUnit)
    .set({
      // One that had come back on an ordinary return is still with the shop.
      status: sql`case when ${serialUnit.returnRequestId} is null then 'sold' else 'returned' end`,
      replacedById: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(serialUnit.storeId, ctx.storeId),
        eq(serialUnit.orderId, input.oldOrderId),
        eq(serialUnit.status, 'replaced'),
        notOfAnotherClaim(input.newOrderId),
      ),
    )
    .returning({ id: serialUnit.id })
  await addEvents(
    ctx,
    undone.map((u) => ({
      serialUnitId: u.id,
      kind: 'replacement_undone' as const,
      orderId: input.newOrderId,
      author: input.author,
    })),
  )
}
