/** SOURCE OF TRUTH: challanBlocks, CHALLAN_REFUSALS
 * WHAT:  Whether an order can get a delivery challan now, and if not why, in one statement for a
 *        whole page of orders.
 * WHY:   A challan is for goods sent without a GST invoice and not as a sale (CGST rule 55(1)(c)).
 *        So the order brought no new money: its total is 0, or it is marked as a replacement and
 *        paid with the old order's money (`order.carried_over_paise`). The menu hides the action
 *        with the same answer the server refuses by, so the two cannot disagree.
 * WHERE: order-states.ts (the order menu), challan.ts (making one).
 */
import { address, fulfillmentOrder, order, orderLine, type StoreTx } from '@commerce/db'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { deliveryChallan, invoice } from './schema'

/** Why an order gets no challan, in the words the admin shows. */
export const CHALLAN_REFUSALS = {
  not_open: 'A draft or cancelled order sends nothing, so it gets no delivery challan.',
  test: 'This is a test order, so it gets no delivery challan.',
  paid: 'The customer paid for this order. A delivery challan here is only for goods sent free.',
  invoiced: 'This order already has a GST invoice, and the goods go with that.',
  has_challan: 'This order already has a delivery challan. Cancel it first to make a new one.',
  no_goods: 'This order has no goods to send.',
  not_india: 'A delivery challan needs a delivery address in India.',
  several_gst:
    'This order ships from more than one GST number. A delivery challan covers one sender only.',
} as const
export type ChallanBlock = keyof typeof CHALLAN_REFUSALS

/** Each order's block, or null when a challan can be made. Orders of another store are left out. */
export async function challanBlocks(
  tx: StoreTx,
  storeId: string,
  orderIds: readonly string[],
): Promise<Map<string, ChallanBlock | null>> {
  if (orderIds.length === 0) return new Map()
  const rows = await tx
    .select({
      id: order.id,
      status: order.status,
      isTest: order.isTest,
      totalPaise: order.totalPaise,
      carriedOverPaise: order.carriedOverPaise,
      country: address.country,
      invoiced: sql<boolean>`exists (select 1 from ${invoice} where ${invoice.orderId} = ${order.id} and ${invoice.kind} = 'tax_invoice' and ${invoice.status} = 'issued')`,
      hasChallan: sql<boolean>`exists (select 1 from ${deliveryChallan} where ${deliveryChallan.orderId} = ${order.id} and ${deliveryChallan.status} = 'issued')`,
      hasGoods: sql<boolean>`exists (select 1 from ${orderLine} where ${orderLine.orderId} = ${order.id} and ${orderLine.quantity} > 0 and not ${orderLine.giftCard})`,
      gstNumbers: sql<number>`(select count(distinct ${fulfillmentOrder.gstRegistrationId}) from ${fulfillmentOrder} where ${fulfillmentOrder.orderId} = ${order.id} and ${fulfillmentOrder.status} <> 'cancelled')::int`,
    })
    .from(order)
    .leftJoin(address, eq(address.id, order.shippingAddressId))
    .where(and(eq(order.storeId, storeId), inArray(order.id, [...orderIds])))
  return new Map(rows.map((r) => [r.id, blockOf(r)]))
}

function blockOf(o: {
  status: string
  isTest: boolean
  totalPaise: number
  carriedOverPaise: number | null
  country: string | null
  invoiced: boolean
  hasChallan: boolean
  hasGoods: boolean
  gstNumbers: number
}): ChallanBlock | null {
  if (o.status === 'draft' || o.status === 'cancelled') return 'not_open'
  if (o.isTest) return 'test'
  if (o.invoiced) return 'invoiced'
  if (o.hasChallan) return 'has_challan'
  if (o.totalPaise > (o.carriedOverPaise ?? 0)) return 'paid'
  if (!o.hasGoods) return 'no_goods'
  if (o.country?.toUpperCase() !== 'IN') return 'not_india'
  if (o.gstNumbers > 1) return 'several_gst'
  return null
}
