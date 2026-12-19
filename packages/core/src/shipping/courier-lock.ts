/** SOURCE OF TRUTH: lockCourierRequest, WHAT: makes two requests about the same parcel or pickup wait for each other until the first one's transaction ends / WHY: a double click or two staff at once asked the courier twice (pickup booked twice, "try again" sent twice); the caller reads the row again after the lock and finds what the first did / WHERE: schedulePickup (pickup.ts), applyNdrAction (ndr.ts), returnShipmentToSender (shipment-cancel.ts). An advisory lock, not a row lock, so tracking scans still save while a courier is slow. */
import { sql } from 'drizzle-orm'
import type { StoreContext } from '../context'

/** Wait for any other request holding the same key in this store; held until the transaction ends. */
export async function lockCourierRequest(
  ctx: StoreContext,
  key: `pickup:${string}` | `parcel:${string}`,
): Promise<void> {
  await ctx.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`courier_request:${ctx.storeId}:${key}`}, 0))`,
  )
}
