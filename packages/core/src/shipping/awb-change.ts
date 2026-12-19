/** SOURCE OF TRUTH: AWB change
 * WHAT:  a courier moved a booked parcel to a new AWB on its own: the shipment takes the new
 *        AWB, its old tracking is cleared (it was the old AWB's), and the order says so.
 * WHY:   order #2503 (28 Nov 2026): RapidShyp's schedule_pickup answered a new AWB, we kept the
 *        old one, and tracking asked about an AWB RapidShyp no longer used. The DB was fixed by
 *        hand; this is that fix, done when the courier tells us.
 * WHERE: `schedulePickup` (./pickup.ts) with the adapter's `awbChanges`, and
 *        `createShipmentForOrder` (./shipments.ts) with `awbChangedFrom` (note only: the row is
 *        written with the new AWB already).
 */
import { orderNote, shipment } from '@commerce/db'
import { and, eq, ne } from 'drizzle-orm'
import type { StoreContext } from '../context'

/** The order note's words. Author 'system': nobody on the team made the change. */
export const awbChangedNoteBody = (courier: string, from: string, to: string): string =>
  `${courier} changed AWB from ${from} to ${to}. Tracking now follows ${to}.`

/** Write the "courier changed AWB" note on the order. */
export async function noteAwbChanged(
  ctx: StoreContext,
  orderId: string,
  courier: string,
  change: { from: string; to: string },
): Promise<void> {
  await ctx.tx.insert(orderNote).values({
    storeId: ctx.storeId,
    orderId,
    body: awbChangedNoteBody(courier, change.from, change.to),
    author: 'system',
  })
}

/**
 * Move this courier's shipment on AWB `from` (one of `shipmentIds`) to AWB `to`: the waybill
 * changes, the stored tracking and tracking link (both the old AWB's) are cleared, and the order
 * gets the note. Nothing happens when no such shipment is found, or when `to` is already another
 * shipment's AWB with this courier (the unique key would refuse it; the note says to check).
 * Returns true when the shipment moved.
 */
export async function moveShipmentToCourierAwb(
  ctx: StoreContext,
  input: {
    provider: string
    courier: string
    shipmentIds: string[]
    from: string
    to: string
  },
): Promise<boolean> {
  const from = input.from.trim()
  const to = input.to.trim()
  if (!from || !to || from === to) return false
  const [row] = await ctx.tx
    .select({ id: shipment.id, orderId: shipment.orderId })
    .from(shipment)
    .where(
      and(
        eq(shipment.storeId, ctx.storeId),
        eq(shipment.provider, input.provider),
        eq(shipment.waybill, from),
      ),
    )
    .limit(1)
  if (!row || !input.shipmentIds.includes(row.id)) return false
  const [taken] = await ctx.tx
    .select({ id: shipment.id })
    .from(shipment)
    .where(
      and(eq(shipment.provider, input.provider), eq(shipment.waybill, to), ne(shipment.id, row.id)),
    )
    .limit(1)
  if (taken) {
    await ctx.tx.insert(orderNote).values({
      storeId: ctx.storeId,
      orderId: row.orderId,
      body: `${input.courier} says AWB ${from} is now ${to}, but ${to} is already on another shipment here. Check both in ${input.courier}'s panel.`,
      author: 'system',
    })
    return false
  }
  await ctx.tx
    .update(shipment)
    .set({ waybill: to, tracking: null, trackingUrl: null, updatedAt: new Date() })
    .where(eq(shipment.id, row.id))
  await noteAwbChanged(ctx, row.orderId, input.courier, { from, to })
  return true
}
