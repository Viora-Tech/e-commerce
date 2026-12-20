/** Copy for the cart page and the discount code field shared with checkout. */
export const cartContent = {
  title: 'Your cart',
  heading: 'Cart',
  itemCount: (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`,
  remove: 'Remove',
  preorder: 'Pre-order',
  /** The line's price went up since it was added (a sale ended; core cart/reprice.ts). */
  priceChanged: 'The price of this item has changed since you added it.',
  /** A pre-order campaign keeps its pre-orders apart from in-stock items (#143). */
  preorderMixedCart:
    'Pre-orders ship on their own. Check out your cart first, or remove the in-stock items, then add this.',
  /** Why an item did not go into the cart, shown by the button pressed (`lib/cart-refusal.ts`). */
  refused: {
    soldOut: 'This item has just sold out, so it was not added to your cart.',
    preorderFull: 'Pre-orders for this item are full, so it was not added to your cart.',
    /** Other choices of the same product already fill the store's cart limit (#156). */
    cartLimit: (title: string, max: number) =>
      `You can buy up to ${max} of ${title || 'this item'} in one order, and your cart has that many.`,
    /** The line already holds the most it may: the cart limit or what is left to pre-order. */
    atMost: 'Your cart already has the most of this item you can order.',
    notOnSale: 'This item is not on sale yet.',
    hidden: 'This item is no longer sold here.',
    notSoldInMarket: 'This item is not sold in your country.',
    /** Anything else, on an imported theme. */
    failed: 'This item could not be added to your cart. Please try again.',
  },
  continueShopping: 'Continue shopping',
  paymentMethods: 'Ways to pay',
  /** A store's ways to pay by method id; a method not named here stays out of the row. */
  payments: { upi: 'UPI', card: 'Cards', cod: 'Cash on delivery', emi: 'EMI' } as Record<
    string,
    string
  >,
  /**
   * A market abroad pays online: cards, and UPI when the parcel goes to an Indian address (the
   * checkout follows the address, owner 1 Nov). No cash on delivery or EMI there.
   */
  paymentsAbroad: ['Cards', 'UPI for Indian addresses'],
  summary: 'Order summary',
  upiPay: 'Pay',
  upiWith: 'with UPI',
  upiSave: 'Save',
  subtotal: 'Subtotal',
  shipping: 'Shipping',
  shippingFree: 'Free',
  shippingAtCheckout: 'Calculated at checkout',
  freeShipping: {
    remaining: (amount: string) => `Add ${amount} more for free shipping`,
    unlocked: 'Your order ships free',
    label: 'Progress towards free shipping',
  },
  total: 'Total',
  /** Theme settings > Cart > Order note: the box in the drawer and on the cart page. */
  note: { label: 'Order note', placeholder: 'Anything we should know about this order?' },
  /** After "Buy again", the order's items that could not go in the cart (#162). */
  reorderSkipped: {
    heading:
      'Some items from your order could not be added, as they are sold out or no longer sold here:',
    more: (n: number) => (n === 1 ? 'and 1 more' : `and ${n} more`),
  },
  taxes: 'Inclusive of all taxes.',
  taxesAtCheckout: 'Taxes included. Shipping calculated at checkout.',
  taxesAtCheckoutAbroad: 'Shipping calculated at checkout.',
  checkout: 'Check out',
  drawer: {
    close: 'Close cart',
    viewCart: 'View cart',
    loading: 'Loading your cart…',
    failed: 'Could not load your cart. Open the cart page instead.',
    decrease: (title: string) => `One less ${title}`,
    increase: (title: string) => `One more ${title}`,
  },
  empty: {
    heading: 'Your cart is empty',
    body: 'Find something worth gliding on.',
    cta: 'Continue shopping',
  },
} as const

export const discountFieldContent = {
  label: 'Discount code',
  placeholder: 'Enter code',
  apply: 'Apply',
  remove: 'Remove',
  applied: (code: string) => `${code} applied`,
  automatic: 'Offer applied',
  errors: {
    invalid: 'That code is not valid.',
    not_applicable: 'That code does not apply to the items in your cart.',
    min_subtotal: 'Your order is below the minimum for that code.',
    limit_reached: 'That code has reached its usage limit.',
    min_quantity: 'Add more items to use that code.',
    not_eligible: 'That code is not available for your account.',
    first_order_only: 'That code is for first orders only, and you have ordered with us before.',
  } as Record<string, string>,
  rejected: (code: string) => `${code} no longer applies and was removed.`,
} as const
