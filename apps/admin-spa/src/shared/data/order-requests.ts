/** Returns, exchanges and claims as the order page tells them: the Returns card's lines and the notes under the products. */
export const orderRequestsContent = {
  problem: 'Problem',
  oldItem: 'Old item',
  newItem: 'New item',
  notBack: 'not back yet',
  back: (day: string) => `back on ${day}`,
  condition: { good: 'good', used: 'used', damaged: 'damaged' } as Record<string, string>,
  order: (n: number) => `order #${n}`,
  notSent: 'not sent yet',
  sent: (day: string) => `sent on ${day}`,
  expected: (day: string) => `expected ${day}`,
  /** A finished request says what the customer got. */
  results: {
    exchange: 'Replaced',
    repair: 'Repaired',
    refund: 'Refunded',
    store_credit: 'Store credit',
    send_back: 'Sent back',
    reship: 'Sent again',
  } as Record<string, string>,
  exchanged: 'Exchanged',
  notes: {
    /** Only some pieces of the line, before the words below. */
    part: (n: number, of: number) => `${n} of ${of}: `,
    open: {
      return: 'Return open',
      exchange: 'Exchange open',
      warranty: 'Warranty claim open',
      rto: 'Came back to you',
    },
    /** The words before and after the linked order number: "New one in #71 · not sent yet". */
    sent: { before: 'New one sent in', after: '', on: (day: string) => `· ${day}` },
    notSent: { before: 'New one in', after: '· not sent yet' },
    freeFor: { before: 'For', after: '' },
  },
  /** The badges beside a product's name. */
  badges: {
    replaced: 'Replaced',
    exchanged: 'Exchanged',
    exchangedPart: (n: number, of: number) => `${n} of ${of} exchanged`,
    open: { return: 'Return', exchange: 'Exchange', warranty: 'Warranty claim' },
    free: 'Free replacement',
  },
  /** The row under a replaced product, for the new item: "Replacement · #2624 · 21 Dec". */
  replacement: {
    label: 'Replacement',
    on: (n: number, day: string) => `#${n} · ${day}`,
    notSent: '· not sent yet',
  },
  challan: {
    title: 'No delivery challan yet',
    body: 'This item goes out free, without a GST invoice. A delivery challan is the paper that goes with it.',
    action: 'Make delivery challan',
  },
} as const
