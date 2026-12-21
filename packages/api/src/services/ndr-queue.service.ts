/** SOURCE OF TRUTH: listNdrQueue, sendBackWay
 * WHAT:  The merchant app's failed-delivery cards: each parcel waiting for a decision with its
 *        reason, the shopper's name, city and phone, and what its courier takes over the API.
 * WHY:   `shipments.listNdr` has neither the phone for "Call" nor what the courier accepts, and
 *        the app offers only actions the server would carry out.
 * WHERE: `shipments.listNdrQueue` (routers/shipments.ts) -> apps/merchant, Store > Shipments.
 */
import { connectedShippingProviders, type ShippingRegistry } from '@commerce/core'
import { SHIPMENT_TAB_STATUSES } from '@commerce/core/shipment-tabs'
import type { StoreTx } from '@commerce/db'
import { address, customer, order, shipment } from '@commerce/db'
import { and, count, desc, eq, inArray, sql } from 'drizzle-orm'
import { loadShippingSettings } from './shipping.service'

/**
 * Couriers whose own failed-delivery call takes "return it" (`ndrAction` with `rto`). Shiprocket
 * and Xpressbees refuse it, and Delhivery's call only knows re-attempt: its return is the cancel
 * after pickup (`orders.sendBackShipment`, capability `rto_after_pickup`).
 */
const NDR_TAKES_RETURN: ReadonlySet<string> = new Set(['rapidshyp', 'ekart', 'shadowfax'])

/** Which call sends a failed parcel back: `rto` is `orders.sendBackShipment`, `ndr` is
 *  `shipments.ndrAction`; null when the courier takes neither from here. */
export function sendBackWay(
  providerId: string,
  takes: { rtoAfterPickup: boolean; ndr: boolean },
): 'rto' | 'ndr' | null {
  if (takes.rtoAfterPickup) return 'rto'
  return takes.ndr && NDR_TAKES_RETURN.has(providerId) ? 'ndr' : null
}

/** Parcels on their way with a failed delivery waiting for the merchant, newest first (the same
 *  parcels as `shipmentCounts().needsAttention`). */
export async function listNdrQueue(
  tx: StoreTx,
  storeId: string,
  registry: ShippingRegistry,
  secret: string,
  input: { page: number; perPage: number },
) {
  const settings = await loadShippingSettings(tx, storeId)
  const { providers } = connectedShippingProviders(registry, settings, secret)
  const where = and(
    eq(shipment.storeId, storeId),
    eq(shipment.ndrStatus, 'pending'),
    inArray(shipment.status, SHIPMENT_TAB_STATUSES.inTransit),
  )
  const [total] = await tx.select({ n: count() }).from(shipment).where(where)
  const rows = await tx
    .select({
      id: shipment.id,
      orderId: shipment.orderId,
      orderNumber: order.number,
      waybill: shipment.waybill,
      provider: shipment.provider,
      serviceLabel: shipment.serviceLabel,
      reason: shipment.ndrReason,
      raisedAt: shipment.ndrRaisedAt,
      customerName: sql<string | null>`coalesce(${address.name}, ${customer.name})`,
      phone: sql<string | null>`coalesce(${address.phone}, ${order.phone})`,
      city: address.city,
    })
    .from(shipment)
    .innerJoin(order, eq(order.id, shipment.orderId))
    .leftJoin(address, eq(address.id, order.shippingAddressId))
    .leftJoin(customer, eq(customer.id, order.customerId))
    .where(where)
    .orderBy(desc(shipment.ndrRaisedAt), desc(shipment.id))
    .limit(input.perPage)
    .offset((input.page - 1) * input.perPage)
  return {
    total: total?.n ?? 0,
    items: rows.map((r) => {
      const provider = providers.find((p) => p.id === r.provider)
      const capabilities = registry.get(r.provider)?.capabilities ?? []
      const ndr = Boolean(provider?.ndrAction)
      return {
        ...r,
        providerLabel: provider?.label ?? registry.get(r.provider)?.label ?? r.provider,
        /** The courier is connected and takes "try again" over its API. */
        canReattempt: ndr,
        sendBack: sendBackWay(r.provider, {
          rtoAfterPickup: Boolean(provider) && capabilities.includes('rto_after_pickup'),
          ndr,
        }),
      }
    }),
  }
}
