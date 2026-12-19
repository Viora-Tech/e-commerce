/** Checkout's words when the total went up while the page was open and Pay was stopped. */

export const checkoutTotalContent = {
  totalChanged: (total: string) =>
    `The total changed to ${total}. Please check it and pay again.`,
  /** The total is the same, but more of it is due now (a bigger pre-order deposit, less credit). */
  payNowChanged: (amount: string) =>
    `The amount to pay now changed to ${amount}. Please check it and pay again.`,
}
