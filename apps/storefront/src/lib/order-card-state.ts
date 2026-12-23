/** SOURCE OF TRUTH: My Orders tabs and card button — WHAT: which tab an order sits in, its chip tone and its one button / WHY: owner's 22 Dec answers, Figma 1435:15168 "Account orders · restyle" */
import type { ShopperOrderSummary } from '@commerce/core'

export type OrderTab = 'active' | 'completed'

/** The one button an order card shows. */
export type OrderCardAction = 'track' | 'view' | 'help' | 'review' | 'buyAgain'

/** The status chip's colour: quiet, brand (on its way), good, bad. */
export type OrderChipTone = 'neutral' | 'brand' | 'good' | 'bad'

type CardOrder = Pick<
  ShopperOrderSummary,
  'status' | 'shipment' | 'fulfillmentStatus' | 'openRequest'
>

const ON_ITS_WAY = new Set<ShopperOrderSummary['shipment']>([
  'picked_up',
  'in_transit',
  'out_for_delivery',
])

const delivered = (o: CardOrder) => o.shipment === 'delivered'

/** All of it came back to the shop (a return received or an RTO back in the warehouse). */
const returned = (o: CardOrder) => o.fulfillmentStatus === 'returned'

/**
 * Active: not delivered yet, or a return, exchange or warranty request is still open.
 * Completed: delivered with nothing open, cancelled, or returned.
 */
export function orderTab(o: CardOrder): OrderTab {
  if (o.openRequest) return 'active'
  if (o.status === 'cancelled' || returned(o) || delivered(o)) return 'completed'
  return 'active'
}

/** `?tab=completed` opens Completed; anything else is Active. */
export const tabFromQuery = (tab: string | string[] | undefined): OrderTab =>
  tab === 'completed' ? 'completed' : 'active'

/**
 * The card's one button. On its way: Track order. An open request or a parcel coming back:
 * Get help. Delivered: Leave review while the Reviews app is on and the order is not reviewed
 * yet, else Buy again. Cancelled: Buy again. Anything else (processing, returned): View order.
 */
export function orderCardAction(o: CardOrder, canReview: boolean): OrderCardAction {
  if (o.openRequest || (o.shipment === 'rto' && !returned(o))) return 'help'
  if (o.status === 'cancelled') return 'buyAgain'
  if (returned(o)) return 'view'
  if (delivered(o)) return canReview ? 'review' : 'buyAgain'
  if (ON_ITS_WAY.has(o.shipment)) return 'track'
  return 'view'
}

/** The chip's colour for the order's state. */
export function orderChipTone(o: CardOrder): OrderChipTone {
  if (o.status === 'cancelled' || o.shipment === 'rto' || o.shipment === 'cancelled') return 'bad'
  if (delivered(o)) return 'good'
  if (ON_ITS_WAY.has(o.shipment)) return 'brand'
  return 'neutral'
}
