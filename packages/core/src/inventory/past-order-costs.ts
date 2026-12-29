/** SOURCE OF TRUTH: updatePastOrderCosts, landedCostByVariant — "Also update the cost on orders
 * already sold" — WHAT: after a purchase order or inbound shipment is costed (received, its
 * lines, charges or exchange rate edited, or a document applied), gives its variants' sold
 * order lines the new landed unit cost, but only lines with no cost yet, or lines this same
 * costing group (the purchase order, or every purchase order on its inbound shipment) costed
 * before (`order_line.cost_purchase_order_id` in the group, set here and by a first cost from
 * receiving, so editing that order's charges later moves them again). Lines costed by another
 * purchase order, fixed by hand (SQL refills: estimated, no purchase order) or snapshotted at
 * sale never change; nor do cancelled, fully refunded, test and draft orders, gift cards and
 * stock. Unshipped pre-order lines still on the cost estimated at sale (no purchase order) take
 * it too: they wait for this stock (29 Dec 2026). WHY: sold orders keep the cost they had when sold; when the merchant ticks the box,
 * profit follows the real landed cost (before 4 Dec 2026 this was done by hand with guarded
 * SQL refills). 5 Dec: the first version moved every estimated line, so shipment B's cost
 * overwrote mice already costed from shipment A.
 */
import { order, orderLine, purchaseOrder, purchaseOrderLine, type StoreTx } from '@commerce/db'
import { and, eq, inArray, isNull, ne, notInArray, or, sql } from 'drizzle-orm'
import { lockCostingGroup } from './costing'
import { unshippedPreorderEstimate } from '../order/sale-cost-backfill'
import { divRound } from './landed-cost'

/** Purchase orders whose landed cost is real enough to give to sold orders. */
export const COSTED_STATUSES = ['ordered', 'partially_received', 'received', 'closed'] as const

export type LandedLine = {
  purchaseOrderId?: string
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
 * The purchase order recorded as each variant's cost source: the one asked for when it holds
 * the variant, else the first (by id) of the group that does. On a shipment with the variant
 * on several orders any group member will do, since the refill matches by group membership.
 */
function costSourceByVariant(
  lines: readonly LandedLine[],
  preferred: string | null,
): Map<string, string> {
  const out = new Map<string, string>()
  for (const l of lines) {
    if (l.landedUnitCostPaise === null || !l.purchaseOrderId) continue
    const had = out.get(l.variantId)
    if (had === preferred) continue
    if (had === undefined || l.purchaseOrderId === preferred || l.purchaseOrderId < had) {
      out.set(l.variantId, l.purchaseOrderId)
    }
  }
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
        inArray(purchaseOrderLine.purchaseOrderId, group.orderIds),
        inArray(purchaseOrder.status, [...COSTED_STATUSES]),
      ),
    )
  const costs = landedCostByVariant(lines)
  const sourceOf = costSourceByVariant(lines, 'purchaseOrderId' in of ? of.purchaseOrderId : null)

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
      .set({
        costAtSalePaise: cost,
        costEstimated: true,
        costPurchaseOrderId: sourceOf.get(variantId) ?? null,
      })
      .where(
        and(
          eq(orderLine.storeId, storeId),
          eq(orderLine.variantId, variantId),
          eq(orderLine.giftCard, false),
          // No cost yet, or one this group gave before; another order's or a hand-fixed cost stays.
          or(
            isNull(orderLine.costAtSalePaise),
            and(
              eq(orderLine.costEstimated, true),
              inArray(orderLine.costPurchaseOrderId, group.orderIds),
            ),
            // An unshipped pre-order still on the estimate copied at sale waits for this stock.
            unshippedPreorderEstimate(),
          ),
          sql`${orderLine.costAtSalePaise} is distinct from ${cost}`,
          inArray(orderLine.orderId, soldOrders),
        ),
      )
      .returning({ id: orderLine.id })
    updated += rows.length
  }
  return updated
}
