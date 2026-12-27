/** Copy for "Cancel order", taking over an imported order, and the order edit page. */
import { siteConfig } from '@commerce/config/site'
import type { OrderCancelReason } from '@commerce/core'

/** The three ways money goes back, shared by the cancel dialog and the edit review. */
export const refundRouteContent = {
  heading: 'Refund',
  original: (via: string) => `Refund to the original payment (${via})`,
  originalHint: 'The money goes back the way the customer paid.',
  manual: 'Mark as refunded by hand',
  manualHint: 'You send the money yourself (UPI, bank transfer, cash). Only recorded here.',
  storeCredit: 'Store credit',
  storeCreditHint: "The amount goes onto the customer's store credit balance. No code is sent.",
  none: 'No refund',
  noneHint: 'Nothing goes back now. You can refund later from the payment card.',
  unavailable:
    'This payment was taken on another platform or a gateway that is no longer connected, so it can only be marked as refunded by hand.',
  amount: (amount: string) => `${amount} to refund`,
} as const

export const orderCancelContent = {
  title: (number: number) => `Cancel order #${number}?`,
  body: 'The order closes. You can restore it from More actions as long as no money went back. Cancel any booked courier pickup separately.',
  refundHeading: 'Refund payment',
  later: 'Later',
  laterHint: 'Nothing goes back now. You can refund from the payment card any time.',
  /** The one-line row's right side for Later (owner, 27 Dec 2026: compact refund rows). */
  laterShort: 'Nothing now',
  /** Money already sent back by hand (UPI, bank, cash): cancel and record it (27 Dec 2026). */
  anotherWay: 'Already refunded another way',
  anotherWayMethod: 'How you refunded',
  anotherWayReference: 'Reference number (optional)',
  anotherWayReferencePlaceholder: 'UPI or bank reference',
  /** "Keep a cancellation charge" (owner, 22 Dec 2026): part stays, the rest goes back. */
  charge: {
    toggle: 'Keep a cancellation charge',
    /** The folded header's right side once a valid charge is set. */
    kept: (amount: string) => `${amount} kept`,
    hint: 'Keep part of the payment and refund the rest.',
    percent: 'Percent',
    amount: 'Amount',
    percentLabel: 'Charge in percent',
    amountLabel: 'Charge in rupees',
    split: (keep: string, refund: string) => `Keep ${keep} · Refund ${refund}`,
    invalid: (total: string) => `Enter a charge above zero and below ${total}`,
  },
  noExpiry: 'No expiry date',
  addExpiry: 'Add expiry date',
  expiryLabel: 'Last day the credit can be used',
  reason: 'Reason for cancellation',
  /** #125: Shopify-style reasons, stored as a code with the optional note. */
  reasons: {
    customer: 'Customer changed their mind',
    inventory: 'Out of stock',
    fraud: 'Fraudulent or suspicious order',
    declined: 'Payment declined',
    other: 'Other',
  } satisfies Record<OrderCancelReason, string>,
  note: 'Staff note',
  noteHint: 'Only you and your staff can see this note.',
  reasonPlaceholder: 'For example, which item ran out',
  restock: 'Restock items',
  restockHint: 'Put the unsent items back on sale.',
  restockImported:
    'Off by default for an imported order: its stock came from your old store, which had already taken these items out. Turn it on only if they are back on the shelf and not counted yet.',
  notify: 'Send the customer an email that the order was cancelled',
  notifyHint: 'Email the customer that the order was cancelled.',
  /** A live courier label on the order (owner, 11 Nov 2026): cancelled with the courier first. */
  cancelLabel: (awb: string) => `Also cancel courier label (AWB ${awb})`,
  cancelLabelHint:
    'The courier cancels the label first. If the courier refuses, nothing is cancelled and you see why.',
  cancelLabelRequired:
    'Everything is packed under this label, so the label has to be cancelled with the order.',
  nothingToRefund: 'Nothing was paid, so there is nothing to refund.',
  optionsFailed: 'Could not load how the money can go back.',
  confirm: 'Cancel order',
  /** The red button says what happens (owner, 27 Dec 2026). */
  confirmRefund: (amount: string) => `Cancel and refund ${amount}`,
  confirmCredit: (amount: string) => `Cancel and give ${amount} store credit`,
  confirmRecorded: (method: string) => `Cancel, refund recorded (${method})`,
  keep: 'Keep order',
  done: 'Order cancelled',
  failed: 'Could not cancel the order',
} as const

export const orderTakeoverContent = {
  action: `Manage this order in ${siteConfig.brand.name}`,
  hint: 'This order is still open. Take it over to ship, edit or cancel it here.',
  dialogTitle: `Manage this order in ${siteConfig.brand.name}?`,
  dialogBody:
    'It stops being a read-only import: you can book the shipment, mark it fulfilled, edit and cancel it like any order. Stock is not taken again (your old store already counted these items). Its payment stays the old platform’s, so refunds are recorded by hand. This is noted on the timeline and cannot be undone.',
  confirm: `Manage in ${siteConfig.brand.name}`,
  cancel: 'Not now',
  done: 'You can now work on this order here',
  failed: 'Could not take over the order',
  managed: (source: string) => `Imported from ${source}, managed in ${siteConfig.brand.name}`,
  managedBody: 'Taken over from the import: it is shipped, edited and cancelled here now.',
  managedBy: (who: string, when: string) => `Taken over by ${who}, ${when}`,
} as const

/** "Mark as paid" on an imported order (Imported card, More actions). */
export const importedMarkPaidContent = {
  action: 'Mark as paid',
  hint: 'The old platform says this order is not paid. If the customer paid, mark it as paid here.',
  dialogTitle: 'Mark this order as paid?',
  dialogBody: (amount: string) =>
    `${amount} will be recorded as a manual payment and the order will show as paid. The customer is not told, no invoice is made and stock does not change. This is noted on the timeline.`,
  dialogBodyNoAmount:
    'The order will show as paid. No money is recorded, the customer is not told, no invoice is made and stock does not change. This is noted on the timeline.',
  confirm: 'Mark as paid',
  cancel: 'Not now',
  done: 'Order marked as paid',
  failed: 'Could not mark the order as paid',
} as const

export const orderEditContent = {
  action: 'Edit order',
  short: 'Edit',
  /** A variant listed without a price yet (#913): the line starts at ₹0 for you to type one. */
  noPrice: 'No price yet',
  pageTitle: (n: number) => `Edit order #${n}`,
  back: (n: number) => `Order #${n}`,
  intro:
    'Add or remove items, add a custom item, change quantities, prices, shipping or discount. Nothing changes until you review and update.',
  items: 'Items',
  search: 'Search products to add',
  /** Opens the product picker, same as on draft orders. */
  browse: 'Browse',
  searching: 'Searching…',
  noResults: 'No products match',
  quantity: 'Quantity',
  price: 'Price',
  remove: 'Remove',
  restore: 'Undo',
  packed: (n: number) => `${n} fulfilled: cannot go lower or change price`,
  /** Under a removed or reduced line: put the units back on sale (#1014). */
  restock: (n: number) => (n === 1 ? 'Restock 1 item' : `Restock ${n} items`),
  addCustom: 'Add custom item',
  custom: 'Custom item',
  lineDiscount: {
    action: 'Add discount',
    title: (name: string) => `Discount on ${name}`,
    amount: 'Amount',
    percent: 'Percent',
    amountLabel: 'Off each item',
    percentLabel: 'Percent off',
    newPrice: (price: string) => `New price: ${price} each`,
    apply: 'Apply',
    cancel: 'Cancel',
    invalid: 'Enter an amount below the price',
  },
  added: 'Added',
  removed: 'Removed',
  giftCard: 'Gift cards cannot be changed',
  charges: 'Shipping and discount',
  shipping: 'Shipping',
  discount: 'Discount',
  shippingLabel: 'Shipping rate name',
  shippingLabelPlaceholder: 'e.g. Bluedart',
  discountLabel: 'Discount reason',
  discountLabelPlaceholder: 'e.g. UPI discount',
  summary: 'Summary',
  subtotal: 'Subtotal',
  total: 'New total',
  totalWas: (amount: string) => `was ${amount}`,
  paid: 'Paid by customer',
  owed: 'Amount to collect',
  owedBack: 'Refund owed',
  /** The live summary before anything is changed (Shopify's wording). */
  noChanges: 'No changes have been made',
  changesTitle: 'Changes',
  unpaid: 'Not paid yet: the customer pays the new total.',
  review: 'Update order',
  discard: 'Discard',
  reviewTitle: 'Review the edit',
  loading: 'Working out the new total…',
  reviewBody: (before: string, after: string) => `The total goes from ${before} to ${after}.`,
  noDifference: 'What was paid still matches the total. Nothing to collect or refund.',
  customerOwes: (amount: string) => `The customer owes ${amount} more.`,
  storeOwes: (amount: string) => `You owe the customer ${amount}.`,
  requestPayment: 'Email the customer a payment link',
  requestPaymentHint:
    'They get a link to pay the difference online. You can also collect it by hand from the order page.',
  noEmail: 'The customer has no email address: collect the difference from the order page.',
  notifyCustomer: 'Send the customer the updated order',
  notifyCustomerHint:
    'By email, and WhatsApp when it is connected. Skipped when the payment link above already goes out.',
  note: 'Reason for edit',
  notePlaceholder: 'Only staff see this, on the timeline (optional)',
  keepEditing: 'Back to editing',
  save: 'Update order',
  saved: 'Order updated',
  failed: 'Could not update the order',
  notEditable: 'This order can no longer be edited.',
  shippedTitle: 'This order has shipped',
  shippedBody: "Changes won't update the shipment; create a new shipment or return if needed.",
  changes: {
    added: (n: number, name: string) => `Add ${n} × ${name}`,
    removed: (name: string) => `Remove ${name}`,
    notRestocked: (line: string) => `${line} (not restocked)`,
    changed: (name: string, from: number, to: number) => `${name}: ${from} → ${to}`,
    shipping: (from: string, to: string) => `Shipping ${from} → ${to}`,
    discount: (from: string, to: string) => `Discount ${from} → ${to}`,
    price: (name: string, from: string, to: string) => `${name}: price ${from} → ${to}`,
    shippingLabel: (to: string) =>
      to ? `Shipping rate name: ${to}` : 'Shipping rate name removed',
    discountLabel: (to: string) => (to ? `Discount reason: ${to}` : 'Discount reason removed'),
  },
} as const
