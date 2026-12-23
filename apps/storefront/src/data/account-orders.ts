/** Copy for My Orders' tabs and cards and the order page's step bar (Figma 1435:15168). */
export const accountOrdersContent = {
  intro: 'Track what is on its way, or review and buy again what has arrived.',
  tabsLabel: 'Orders',
  tabs: {
    active: 'Active',
    completed: 'Completed',
  },
  emptyTab: {
    active: 'Nothing on its way right now.',
    completed: 'Orders show here once they are delivered.',
  },
  /** Under the first product's name: "and 2 more items". */
  more: (n: number) => `and ${n} more ${n === 1 ? 'item' : 'items'}`,
  actions: {
    track: 'Track order',
    view: 'View order',
    help: 'Get help',
    review: 'Leave review',
    buyAgain: 'Buy again',
  },
  steps: {
    label: 'Delivery progress',
    packed: 'Packed',
    shipped: 'Shipped',
    outForDelivery: 'Out for delivery',
    delivered: 'Delivered',
    /** Read out after the step the order is at. */
    current: 'current step',
  },
  cancelledLine: 'Order cancelled',
  returningLine: 'Coming back to us',
}

export type AccountOrdersContent = typeof accountOrdersContent
