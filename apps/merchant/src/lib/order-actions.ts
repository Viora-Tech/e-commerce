/** SOURCE OF TRUTH: the app's order menu
 * WHAT:  Which shipping actions an order offers now, by the same rules the server refuses by.
 * WHY:   A menu item that the server would turn down is a dead button.
 * WHERE: app/order/[id].tsx and components/order-actions-sheet.tsx.
 */
import { canHoldFulfillment } from '@commerce/core/order-edit-rules'
import { UNFULFILLED_STATUSES, UNPAID_PAYMENT_STATUSES } from '@commerce/core/order-status'
import { SHIPMENT_TAB_STATUSES } from '@commerce/core/shipment-tabs'

export type OrderAction = 'hold' | 'release' | 'cancelShipment' | 'sendBack' | 'pickup'

type OrderFacts = {
  status: string
  importedFrom: string | null
  fulfillmentStatus: string
  paymentStatus: string
  paymentMethod: string | null
  hold: object | null
  shipment: {
    status: string
    cancelBlock: string | null
    courierReturns: boolean
    canRequestPickup: boolean
    sameBoxAs: object | null
  } | null
}

const has = (list: readonly string[], value: string) => list.includes(value)

/** "Create shipment": open, worked here, not held, something left to pack, and paid or COD. */
export function canCreateShipment(o: OrderFacts): boolean {
  return (
    o.importedFrom === null &&
    !o.hold &&
    o.status === 'open' &&
    has(UNFULFILLED_STATUSES, o.fulfillmentStatus) &&
    (o.paymentMethod === 'cod' || !has(UNPAID_PAYMENT_STATUSES, o.paymentStatus))
  )
}

/** The menu's actions, quiet ones first; the two that undo a booking last. */
export function orderActions(o: OrderFacts): OrderAction[] {
  const out: OrderAction[] = []
  const s = o.shipment
  // A parcel sharing another order's box is handled from the order it was booked for.
  const own = s !== null && !s.sameBoxAs
  if (own && s.canRequestPickup) out.push('pickup')
  if (canHoldFulfillment(o)) out.push(o.hold ? 'release' : 'hold')
  if (own && s.status === 'created' && s.cancelBlock === null) out.push('cancelShipment')
  if (own && has(SHIPMENT_TAB_STATUSES.inTransit, s.status) && s.courierReturns)
    out.push('sendBack')
  return out
}
