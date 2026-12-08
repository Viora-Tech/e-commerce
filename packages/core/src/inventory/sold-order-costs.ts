/** SOURCE OF TRUTH: soldLinesForPurchaseOrder, applyCostToSoldLines — "Use this cost on sold
 * orders" — WHAT: lists the sold order lines of a purchase order's variants with the cost they
 * hold now and where it came from, and gives the lines the merchant picks this order's landed
 * unit cost (its costing group's, as `updatePastOrderCosts` works it out), marked estimated and
 * linked to this purchase order, so later charge edits and the "Also update the cost on orders
 * already sold" box move them again. WHY: 7 Dec 2026, Waimers' Wooting 60HE V2 pre-orders sold
 * on PO #16's cost really ship from PO #44; the box never touches lines another order costed
 * (5 Dec rule), so the merchant needs to move chosen lines by hand.
 */
import { order, orderLine, purchaseOrder, purchaseOrderLine, type StoreTx } from '@commerce/db'
import { and, desc, eq, inArray, ne, notInArray } from 'drizzle-orm'
import { costingGroup, lockCostingGroup } from './costing'
import { InventoryError } from './levels'
import { COSTED_STATUSES, landedCostByVariant } from './past-order-costs'

/** Most lines the picker shows, newest first. */
export const SOLD_LINES_MAX = 500

export type SoldLineCost = {
  lineId: string
  orderId: string
  orderNumber: number
  placedAt: Date
  title: string | null
  variantTitle: string | null
  quantity: number
  fulfillmentStatus: string
  costAtSalePaise: number | null
  costEstimated: boolean
  /** The purchase order the cost came from, when one did. */
  costPurchaseOrderId: string | null
  costPurchaseOrderNumber: number | null
  /** This order's landed unit cost for the variant; null while it has none. */
  newCostPaise: number | null
  /** Already costed by this order (or its shipment): the box keeps it in step. */
  linked: boolean
}

type PoCosts = { number: number; group: string[]; costs: Map<string, number>; variantIds: string[] }

/** This order's variants and the landed unit cost of each; throws unless it is costed. */
async function poCosts(
  tx: StoreTx,
  storeId: string,
  purchaseOrderId: string,
  lock: boolean,
): Promise<PoCosts> {
  const [po] = await tx
    .select({ number: purchaseOrder.number, status: purchaseOrder.status })
    .from(purchaseOrder)
    .where(and(eq(purchaseOrder.id, purchaseOrderId), eq(purchaseOrder.storeId, storeId)))
  if (!po) throw new InventoryError('PO_NOT_FOUND', 'Purchase order not found', { storeId })
  if (!(COSTED_STATUSES as readonly string[]).includes(po.status)) {
    throw new InventoryError(
      'PO_NOT_COSTED',
      'Only an ordered or received purchase order can give its cost to sold orders',
      { storeId },
    )
  }
  const of = { purchaseOrderId }
  const group = lock ? await lockCostingGroup(tx, storeId, of) : await costingGroup(tx, storeId, of)
  const lines = await tx
    .select({
      purchaseOrderId: purchaseOrderLine.purchaseOrderId,
      variantId: purchaseOrderLine.variantId,
      quantity: purchaseOrderLine.quantity,
      received: purchaseOrderLine.received,
      landedUnitCostPaise: purchaseOrderLine.landedUnitCostPaise,
    })
    .from(purchaseOrderLine)
    .innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseOrderLine.purchaseOrderId))
    .where(
      and(
        eq(purchaseOrder.storeId, storeId),
        inArray(purchaseOrderLine.purchaseOrderId, group.orderIds),
        inArray(purchaseOrder.status, [...COSTED_STATUSES]),
      ),
    )
  const variantIds = [
    ...new Set(lines.filter((l) => l.purchaseOrderId === purchaseOrderId).map((l) => l.variantId)),
  ]
  return { number: po.number, group: group.orderIds, costs: landedCostByVariant(lines), variantIds }
}

/** Sold, real orders: not draft, cancelled, test or fully refunded. */
const soldOrder = (storeId: string) =>
  and(
    eq(order.storeId, storeId),
    eq(order.isTest, false),
    notInArray(order.status, ['draft', 'cancelled']),
    ne(order.paymentStatus, 'refunded'),
  )

/**
 * The sold order lines of this purchase order's variants (gift cards left out), newest first,
 * with their cost now, where it came from and the cost this order would give them.
 */
export async function soldLinesForPurchaseOrder(
  tx: StoreTx,
  storeId: string,
  purchaseOrderId: string,
): Promise<{ purchaseOrderNumber: number; lines: SoldLineCost[]; capped: boolean }> {
  const po = await poCosts(tx, storeId, purchaseOrderId, false)
  if (po.variantIds.length === 0)
    return { purchaseOrderNumber: po.number, lines: [], capped: false }
  const rows = await tx
    .select({
      lineId: orderLine.id,
      orderId: order.id,
      orderNumber: order.number,
      placedAt: order.placedAt,
      title: orderLine.title,
      variantTitle: orderLine.variantTitle,
      quantity: orderLine.quantity,
      variantId: orderLine.variantId,
      fulfillmentStatus: order.fulfillmentStatus,
      costAtSalePaise: orderLine.costAtSalePaise,
      costEstimated: orderLine.costEstimated,
      costPurchaseOrderId: orderLine.costPurchaseOrderId,
    })
    .from(orderLine)
    .innerJoin(order, eq(order.id, orderLine.orderId))
    .where(
      and(
        soldOrder(storeId),
        eq(orderLine.storeId, storeId),
        eq(orderLine.giftCard, false),
        inArray(orderLine.variantId, po.variantIds),
      ),
    )
    .orderBy(desc(order.placedAt), desc(order.number))
    .limit(SOLD_LINES_MAX)
  const sourceIds = [
    ...new Set(rows.map((r) => r.costPurchaseOrderId).filter((id): id is string => id !== null)),
  ]
  const numbers = new Map(
    sourceIds.length === 0
      ? []
      : (
          await tx
            .select({ id: purchaseOrder.id, number: purchaseOrder.number })
            .from(purchaseOrder)
            .where(and(eq(purchaseOrder.storeId, storeId), inArray(purchaseOrder.id, sourceIds)))
        ).map((p) => [p.id, p.number]),
  )
  const lines = rows.map(({ variantId, ...r }) => ({
    ...r,
    costPurchaseOrderNumber: r.costPurchaseOrderId
      ? (numbers.get(r.costPurchaseOrderId) ?? null)
      : null,
    newCostPaise: po.costs.get(variantId) ?? null,
    linked:
      r.costEstimated && r.costPurchaseOrderId !== null && po.group.includes(r.costPurchaseOrderId),
  }))
  return { purchaseOrderNumber: po.number, lines, capped: rows.length === SOLD_LINES_MAX }
}

/**
 * Give the chosen sold lines this purchase order's landed unit cost, estimated and linked to
 * it. Every line must be a sold line of this order's variants in this store, and the variant
 * must have a landed cost. Returns how many lines changed.
 */
export async function applyCostToSoldLines(
  tx: StoreTx,
  storeId: string,
  input: { purchaseOrderId: string; lineIds: readonly string[] },
): Promise<number> {
  const ids = [...new Set(input.lineIds)]
  if (ids.length === 0) return 0
  const po = await poCosts(tx, storeId, input.purchaseOrderId, true)
  const rows = await tx
    .select({ id: orderLine.id, variantId: orderLine.variantId })
    .from(orderLine)
    .innerJoin(order, eq(order.id, orderLine.orderId))
    .where(
      and(
        soldOrder(storeId),
        eq(orderLine.storeId, storeId),
        eq(orderLine.giftCard, false),
        inArray(orderLine.id, ids),
      ),
    )
  const variants = new Set(po.variantIds)
  const usable = rows.filter((r) => variants.has(r.variantId) && po.costs.has(r.variantId))
  if (usable.length !== ids.length) {
    throw new InventoryError(
      'SOLD_LINE_NOT_ALLOWED',
      'Some lines are not sold lines of this purchase order’s products with a landed cost',
      { storeId },
    )
  }
  let updated = 0
  for (const [variantId, cost] of po.costs) {
    const lineIds = usable.filter((r) => r.variantId === variantId).map((r) => r.id)
    if (lineIds.length === 0) continue
    const changed = await tx
      .update(orderLine)
      .set({
        costAtSalePaise: cost,
        costEstimated: true,
        costPurchaseOrderId: input.purchaseOrderId,
      })
      .where(and(eq(orderLine.storeId, storeId), inArray(orderLine.id, lineIds)))
      .returning({ id: orderLine.id })
    updated += changed.length
  }
  return updated
}
