/** SOURCE OF TRUTH: canTakeOver, canMarkImportedPaid, importedDuePaise, canStaffCancel, cancelsWithoutRefund, canEditOrder, editsAfterShipping, shippingAddressSettled, canHoldFulfillment, orderDeletable, confirmationResendBlock — WHAT: which orders staff may take over, cancel, edit, hold, delete and resend the confirmation for / WHY: the admin hides the actions and the server refuses them by the same rules; pure, so the browser can import it (`@commerce/core/order-edit-rules`) */
import { UNFULFILLED_STATUSES } from './aggregate-status'

type OrderFacts = { importedFrom: string | null; status: string; fulfillmentStatus: string }

/** Open and not (fully) packed: nothing has left yet that a cancel or an edit would contradict. */
const notShipped = (o: OrderFacts): boolean =>
  o.status === 'open' && (UNFULFILLED_STATUSES as readonly string[]).includes(o.fulfillmentStatus)

/** An imported order still waiting to go out: "Manage this order" on the Imported card. */
export function canTakeOver(o: OrderFacts): boolean {
  return o.importedFrom !== null && notShipped(o)
}

/** Imported payment statuses that still owe money: "Mark as paid" on the Imported card. */
const IMPORTED_STILL_OWED: readonly string[] = ['unpaid', 'partially_paid', 'authorized']

/**
 * "Mark as paid" on an imported order (`markImportedOrderPaid`): the source platform says money
 * is still due and the order is not cancelled. Shipped and delivered imports qualify too.
 */
export function canMarkImportedPaid(
  o: Pick<OrderFacts, 'importedFrom' | 'status'> & { paymentStatus: string },
): boolean {
  return (
    o.importedFrom !== null &&
    o.status !== 'cancelled' &&
    o.status !== 'draft' &&
    IMPORTED_STILL_OWED.includes(o.paymentStatus)
  )
}

/** What "Mark as paid" records on an imported order: the total less the money already in. */
export function importedDuePaise(o: {
  totalPaise: number
  payments: readonly { status: string; amountPaise: number; refundNeeded?: boolean | null }[]
}): number {
  const captured = o.payments
    .filter((p) => (p.status === 'captured' || p.status === 'refunded') && !p.refundNeeded)
    .reduce((sum, p) => sum + p.amountPaise, 0)
  return Math.max(0, o.totalPaise - captured)
}

/**
 * "Cancel order": open and not shipped. An imported order that is still open can be cancelled
 * too (it is taken over first); imported history cannot.
 */
export function canStaffCancel(o: OrderFacts): boolean {
  return notShipped(o)
}

/**
 * Payment statuses where the store holds none of the shopper's money: never paid (cash on
 * delivery not yet collected, a UPI or card checkout that never completed), or already refunded
 * in full. `authorized` is left out on purpose: a held card payment has to be released, which is
 * the order page's decision.
 */
const NOTHING_TO_REFUND: readonly string[] = ['unpaid', 'refunded']

/**
 * "Cancel orders" on the Orders list's selection (#1408): only orders a cancel can close
 * with no refund decision. Worked here (not an import, which is taken over on its page first),
 * cancellable, and holding no money. Paid orders are skipped: their page asks how the money goes
 * back. The server checks the refundable amount as well (`cancelOrderByStaff` with
 * `onlyWithoutRefund`).
 */
export function cancelsWithoutRefund(o: OrderFacts & { paymentStatus: string }): boolean {
  return o.importedFrom === null && canStaffCancel(o) && NOTHING_TO_REFUND.includes(o.paymentStatus)
}

/**
 * "Edit order": worked here (an import is taken over first) and open or completed (delivered). A
 * shipped or delivered order can be edited too (owner decision after #923, #1014): what was packed
 * stays as it is (no fewer units, no new price), new items go out in a new parcel and the order
 * reopens. A cancelled order cannot.
 */
export function canEditOrder(o: OrderFacts): boolean {
  return o.importedFrom === null && (o.status === 'open' || o.status === 'completed')
}

/** Everything is packed or already on its way: an edit will not change what was sent. */
export function editsAfterShipping(o: Pick<OrderFacts, 'fulfillmentStatus'>): boolean {
  return !(UNFULFILLED_STATUSES as readonly string[]).includes(o.fulfillmentStatus)
}

/**
 * Something on the order is packed or already on its way: its shipping address is what went on
 * the parcel, so "Change customer" copies only the new customer's email and phone.
 */
export function shippingAddressSettled(o: Pick<OrderFacts, 'fulfillmentStatus'>): boolean {
  return o.fulfillmentStatus !== 'unfulfilled'
}

/** Why staff hold an order's fulfilment (#1011); `other` leans on the note. */
export const FULFILLMENT_HOLD_REASONS = [
  'awaiting_stock',
  'address_check',
  'payment_check',
  'customer_request',
  'other',
] as const
export type FulfillmentHoldReason = (typeof FULFILLMENT_HOLD_REASONS)[number]

/** "Hold fulfilment": open, worked here, and something is still left to pack. */
export function canHoldFulfillment(o: OrderFacts): boolean {
  return o.importedFrom === null && notShipped(o)
}

/**
 * "Delete order" (owner, 12 Dec 2026): a placed order that is cancelled, archived or a test
 * order. Drafts are deleted from Drafts; an open or completed order is cancelled or archived
 * first. The admin menus show it only then and `deleteOrder` refuses anything else.
 */
export function orderDeletable(o: {
  status: string
  archivedAt?: Date | string | null | undefined
  isTest?: boolean | null | undefined
}): boolean {
  if (o.status === 'draft') return false
  return o.status === 'cancelled' || Boolean(o.archivedAt) || Boolean(o.isTest)
}

/** The order facts that decide whether "Resend order confirmation" applies. */
export type ResendFacts = {
  status: string
  importedFrom: string | null
  email: string | null | undefined
  phone: string | null | undefined
}

/**
 * Whether the confirmation can be resent (`resendOrderConfirmation`): a placed order (not a
 * draft, not cancelled), not an import (a record only), with an email, or a phone the store's
 * WhatsApp channel can reach. Null when it can, else the reason.
 */
export function confirmationResendBlock(o: ResendFacts, whatsapp: boolean): string | null {
  if (o.status === 'draft') return 'A draft is not an order yet: send its invoice'
  if (o.status === 'cancelled') return 'This order is cancelled'
  if (o.importedFrom) return 'Imported orders cannot send messages'
  const email = Boolean(o.email?.trim())
  const phone = whatsapp && Boolean(o.phone?.replace(/\D/g, ''))
  if (!email && !phone) {
    return whatsapp
      ? 'This order has no email address or phone number'
      : 'This order has no email address'
  }
  return null
}
