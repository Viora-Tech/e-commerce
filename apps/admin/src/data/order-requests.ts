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
    replacedOn: (day: string) => `Replaced on ${day}`,
    exchangedOn: (day: string) => `Exchanged on ${day}`,
    open: {
      return: 'Return open',
      exchange: 'Exchange open',
      warranty: 'Warranty claim open',
      rto: 'Came back to you',
    },
    freeFor: 'Free replacement for',
  },
  challan: {
    title: 'No delivery challan yet',
    body: 'This item goes out free, without a GST invoice. A delivery challan is the paper that goes with it.',
    action: 'Make delivery challan',
  },
} as const
