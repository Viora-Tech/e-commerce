/** Checkout's words for a repeated checkout: the same items again, an unpaid transfer, too many unpaid orders. */

const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`

/** "5 minutes ago", "about 4 hours ago", "about 2 days ago". */
const ago = (minutes: number) => {
  if (minutes < 60) return `${count(minutes, 'minute')} ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `about ${count(hours, 'hour')} ago`
  return `about ${count(Math.round(hours / 24), 'day')} ago`
}

export const checkoutRepeatContent = {
  /** The same items, still waiting for payment: no new order. */
  unpaidDuplicate: (n: number | string) =>
    `You already placed this order (#${n}) and it is waiting for payment. Please pay for it to confirm it.`,
  completePayment: 'Pay for this order',
  /** Manual transfer orders: the status page offers paying online instead. */
  changeMethod: 'Change payment method',
  /** The same items, already placed: asked before a second order. */
  placedDuplicate: (minutes: number, n: number | string) =>
    `You ordered this ${ago(minutes)} (#${n}). Order again?`,
  viewOrder: 'View my order',
  orderAgain: 'Yes, order again',
  /** One unpaid UPI or bank transfer order per shopper. */
  unpaidTransfer: (n: number | string) =>
    `You already have an unpaid order #${n}. Pay for it, or choose another payment method.`,
  payForIt: 'Pay for order',
  /** The hourly cap of unpaid checkouts (5 by default; by email, phone, device or IP). */
  tooMany:
    'You have started a few checkouts in the last hour without paying. Please pay for one of them, or try again in an hour.',
  latestOrder: 'Open my latest unpaid order',
}
