/** SOURCE OF TRUTH: rememberHeldOrder — WHAT: an order a failed booking left in the courier's panel, unbooked, recorded as a pending order (`courier_order`) / WHY: "Send to courier panel when booking fails" (owner, 31 Dec 2026): booking again reuses it, a cancel here takes it back / WHERE: `bookWithMemory` (saved-order.ts), on a `CourierError` with `held` */
import { commitBeside, courierOrder } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import type { PushOrderResult } from '@commerce/shipping'
import type { StoreContext } from '../context'

/**
 * A booking the courier turned down left the order in its panel, unbooked (`CourierError.held`):
 * remember it as a pending order, so booking again books that one (`courierOrderFor`) and a
 * cancel here takes it back (`cancelPushedOrders`). Written beside the booking's transaction,
 * which rolls back; `courier_order` points at the order that transaction has locked, so the row
 * lands once it ends. Not awaited: the merchant sees the refusal at once, and a row that cannot
 * be written only goes to the log (the order still waits in the panel).
 */
export function rememberHeldOrder(
  ctx: StoreContext,
  providerId: string,
  orderId: string,
  held: PushOrderResult,
): void {
  const values = {
    externalOrderId: held.externalOrderId,
    externalShipmentId: held.externalShipmentId ?? null,
    status: 'pushed' as const,
    error: null,
  }
  commitBeside(ctx.tx, async (tx) => {
    await tx
      .insert(courierOrder)
      .values({ storeId: ctx.storeId, orderId, provider: providerId, ...values })
      .onConflictDoUpdate({
        target: [courierOrder.orderId, courierOrder.provider],
        set: { ...values, updatedAt: new Date() },
      })
  }).catch((error: unknown) => {
    logger.error('could not remember an order left in the courier panel', {
      storeId: ctx.storeId,
      orderId,
      provider: providerId,
      externalOrderId: held.externalOrderId,
      error,
    })
  })
}
