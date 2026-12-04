/** SOURCE OF TRUTH: updatePastOrderCosts, landedCostByVariant — "Also update the cost on orders
 * already sold" — WHAT: after a purchase order or inbound shipment is costed (received, its
 * lines, charges or exchange rate edited, or a document applied), gives its variants' sold
 * order lines the new landed unit cost, but only lines whose cost was empty or estimated
 * (`cost_estimated`, which this also sets, so a later run for the same order may move them
 * again). Snapshotted costs, cancelled, fully refunded, test and draft orders, gift cards and
 * stock are never touched. WHY: sold orders keep the cost they had when sold; when the
 * merchant ticks the box, profit follows the real landed cost (before 4 Dec 2026 this was done
 * by hand with guarded SQL refills).
 */
import { order, orderLine, purchaseOrder, purchaseOrderLine, type StoreTx } from '@commerce/db'
import { and, eq, inArray, isNull, ne, notInArray, or, sql } from 'drizzle-orm'
import { lockCostingGroup } from './costing'
import { divRound } from './landed-cost'

/** Purchase orders whose landed cost is real enough to give to sold orders. */
const COSTED_STATUSES = ['ordered', 'partially_received', 'received', 'closed'] as const

export type LandedLine = {
  variantId: string
  quantity: number
  received: number
  landedUnitCostPaise: number | null
}

/**
 * One landed unit cost per variant: the unit-weighted average of its lines (received units
 * when some arrived, else the ordered quantity). Lines without a landed cost are skipped.
 */
export function landedCostByVariant(lines: readonly LandedLine[]): Map<string, number> {
  const sums = new Map<string, { value: bigint; units: bigint }>()
  for (const l of lines) {
    if (l.landedUnitCostPaise === null) continue
    const units = BigInt(l.received > 0 ? l.received : l.quantity)
    if (units <= 0n) continue
    const s = sums.get(l.variantId) ?? { value: 0n, units: 0n }
    s.value += units * BigInt(l.landedUnitCostPaise)
    s.units += units
    sums.set(l.variantId, s)
  }
  const out = new Map<string, number>()
  for (const [variantId, s] of sums) out.set(variantId, Number(divRound(s.value, s.units)))
  return out
}

/**
 * Give the landed cost of this purchase order's costing group (the order, or every live order
 * on its inbound shipment) to the matching sold order lines. Run it after the write that
 * costed the group; returns how many order lines changed.
 */
export async function updatePastOrderCosts(
  tx: StoreTx,
  storeId: string,
  of: { purchaseOrderId: string } | { inboundShipmentId: string },
): Promise<number> {
  const group = await lockCostingGroup(tx, storeId, of)
  if (group.orderIds.length === 0) return 0
  const lines = await tx
    .select({
      variantId: purchaseOrderLine.variantId,
      quantity: purchaseOrderLine.quantity,
      received: purchaseOrderLine.received,
      landedUnitCostPaise: purchaseOrderLine.landedUnitCostPaise,
    })
    .from(purchaseOrderLine)
    .innerJoin(purchaseOrder, eq(purchaseOrder.id, purchaseOrderLine.purchaseOrderId))
    .where(
      and(
        inArray(purchaseOrderLine.purchaseOrderId, group.orderIds),
        inArray(purchaseOrder.status, [...COSTED_STATUSES]),
      ),
    )
  const costs = landedCostByVariant(lines)

  const soldOrders = tx
    .select({ id: order.id })
    .from(order)
    .where(
      and(
        eq(order.storeId, storeId),
        eq(order.isTest, false),
        notInArray(order.status, ['draft', 'cancelled']),
        ne(order.paymentStatus, 'refunded'),
      ),
    )
  let updated = 0
  for (const [variantId, cost] of costs) {
    const rows = await tx
      .update(orderLine)
      .set({ costAtSalePaise: cost, costEstimated: true })
      .where(
        and(
          eq(orderLine.storeId, storeId),
          eq(orderLine.variantId, variantId),
          eq(orderLine.giftCard, false),
          or(isNull(orderLine.costAtSalePaise), eq(orderLine.costEstimated, true)),
          sql`${orderLine.costAtSalePaise} is distinct from ${cost}`,
          inArray(orderLine.orderId, soldOrders),
        ),
      )
      .returning({ id: orderLine.id })
    updated += rows.length
  }
  return updated
}
