/** SOURCE OF TRUTH: order page step bar — WHAT: which of Packed, Shipped, Out for delivery, Delivered an order has reached, or the one line shown instead / WHY: Figma 1438:15557 + owner's 22 Dec answer (cancelled and returning hide the bar) */
import type { ShopperOrderSummary } from '@commerce/core'

/** The bar's four steps, in order. */
export const ORDER_STEPS = ['packed', 'shipped', 'outForDelivery', 'delivered'] as const

export type OrderStep = (typeof ORDER_STEPS)[number]

/**
 * What the tracking card shows on top: the bar with the step reached (-1 = placed, nothing done
 * yet), or one line in its place.
 */
export type OrderProgress =
  | { kind: 'steps'; reached: number }
  | { kind: 'cancelled' }
  | { kind: 'returning' }

/**
 * Our shopper shipment states (`ShopperShipmentState`, from the courier's shipment or, without
 * one, the order's fulfilment status) on the bar:
 *
 * | shipment state     | bar                         |
 * | ------------------ | --------------------------- |
 * | `unfulfilled`      | nothing reached yet (-1)    |
 * | `created`          | Packed (label made, ready)  |
 * | `picked_up`        | Shipped                     |
 * | `in_transit`       | Shipped (a lost parcel too) |
 * | `out_for_delivery` | Out for delivery            |
 * | `delivered`        | Delivered                   |
 * | `rto`              | no bar: "Coming back to us" |
 * | `cancelled`        | no bar: "Order cancelled"   |
 *
 * A cancelled order shows "Order cancelled" whatever its shipment says.
 */
const REACHED: Record<ShopperOrderSummary['shipment'], number | 'cancelled' | 'returning'> = {
  unfulfilled: -1,
  created: 0,
  picked_up: 1,
  in_transit: 1,
  out_for_delivery: 2,
  delivered: 3,
  rto: 'returning',
  cancelled: 'cancelled',
}

export function orderProgress(o: Pick<ShopperOrderSummary, 'status' | 'shipment'>): OrderProgress {
  if (o.status === 'cancelled') return { kind: 'cancelled' }
  const at = REACHED[o.shipment]
  if (at === 'cancelled') return { kind: 'cancelled' }
  if (at === 'returning') return { kind: 'returning' }
  return { kind: 'steps', reached: at }
}
