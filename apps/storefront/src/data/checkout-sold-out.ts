/** Checkout's words when an item ran out while the page was open and Pay was stopped. */

export const checkoutSoldOutContent = {
  gone: (title: string) =>
    `${title} just sold out. Remove it to place your order. You have not been charged.`,
  /** Some are left, fewer than the order asks for. */
  fewer: (title: string, left: number) =>
    `Only ${left} of ${title} left. Lower the quantity in your cart to place your order. You have not been charged.`,
  /** The item could not be named (an item inside a set, or stock moved again). */
  unknown:
    'Something in your order just sold out. Please check your cart. You have not been charged.',
}
