/** Copy for the customer page laid out like Shopify's (29 Nov 2026): group, last order, timeline, the Customer card. */
export const customerPageContent = {
  /** The fourth tile of the strip under the header: which group their orders put them in. */
  group: {
    label: 'Group',
    new: 'New',
    returning: 'Returning',
    loyal: 'Loyal',
    atRisk: 'At risk',
    notes: {
      new: 'One order or none yet',
      returning: 'Came back for a second order',
      loyal: (orders: number) => `${orders} orders and still buying`,
      atRisk: (days: number) => `No order in ${days} days`,
    },
  },
  lastOrder: {
    heading: 'Last order placed',
    viewAll: (n: number) => `View all orders (${n})`,
    createOrder: 'Create order',
    emptyHeading: 'No orders yet',
    emptyBody: 'Their first order shows up here. You can also create one for them.',
    total: 'Total',
    quantity: (n: number) => `× ${n}`,
    untitled: 'Untitled item',
    linesFailed: 'Could not load the items on this order',
    moreLines: 'More items are on the order page',
  },
  timeline: {
    heading: 'Timeline',
    placeholder: 'Leave a comment for your team',
    post: 'Post',
    posted: 'Comment posted',
    failed: 'Could not post the comment',
    hint: 'Only your team sees comments.',
    empty: 'Nothing yet. Orders, messages and comments show up here.',
    skipped: (what: string) => `${what} skipped: the address bounced or complained`,
    queued: (what: string) => `${what} waiting to send`,
    more: (n: number) => `Show ${n} older`,
    less: 'Show fewer',
  },
  /** One card for contact, default address and marketing, as on Shopify. */
  customer: {
    heading: 'Customer',
    contact: 'Contact information',
    address: 'Default address',
    marketing: 'Marketing',
    moreAddresses: (n: number) => (n === 1 ? '1 more address' : `${n} more addresses`),
    manage: 'Manage addresses',
    showLess: 'Show less',
  },
  storeCredit: {
    showHistory: 'Show history',
    hideHistory: 'Hide history',
  },
  giftCards: {
    issue: 'Issue',
    balance: 'Balance',
    count: (n: number) => (n === 1 ? '1 gift card' : `${n} gift cards`),
    empty: 'No gift cards issued to this customer',
  },
}
