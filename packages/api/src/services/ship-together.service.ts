import { joinFulfillmentOrders } from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { rebuildOrderDrafts } from '@commerce/plugin-gst-invoices/server'

/**
 * "Ship together" on the order page: the parcels become one, and a GST invoice still waiting in
 * the queue is rebuilt so it bills the joined parcel. One transaction: a refused join changes
 * nothing.
 */
export async function shipTogether(
  tx: StoreTx,
  storeId: string,
  input: { orderId: string; fulfillmentOrderIds: string[]; author: string },
): Promise<{ parcelId: string }> {
  const joined = await joinFulfillmentOrders(
    { tx, storeId },
    input.orderId,
    input.fulfillmentOrderIds,
    { author: input.author },
  )
  await rebuildOrderDrafts(tx, storeId, input.orderId)
  return joined
}
