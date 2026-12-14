/**
 * Copy for the Blocks theme's cart page blocks (`sections/blocks-theme-cart.tsx`): settings
 * labels, what the cart says to shoppers and the words a new section starts with. No dashes.
 */
export const blocksCartContent = {
  fields: {
    heading: 'Heading',
    showCount: 'Show item count',
    imageSize: 'Picture size',
    small: 'Small',
    medium: 'Medium',
    large: 'Large',
    label: 'Label',
    placeholder: 'Placeholder',
    showMethods: 'Show payment methods',
    buttonLabel: 'Button label',
  },
  ui: {
    count: (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`,
    remove: 'Remove',
    decrease: 'Decrease quantity',
    increase: 'Increase quantity',
    quantity: (title: string) => `Quantity of ${title}`,
    subtotal: 'Subtotal',
    shipping: 'Shipping',
    total: 'Total',
    remaining: (amount: string) => `Add ${amount} more for free shipping`,
    unlocked: 'Your order ships free',
    progress: 'Progress towards free shipping',
    payWith: 'Pay with',
  },
  defaults: {
    heading: 'Your cart',
    noteLabel: 'Note for the order',
    notePlaceholder: 'Gift message, delivery instructions …',
    checkout: 'Check out',
    emptyHeading: 'Your cart is empty',
    emptyText: '<p>Find something you love in the shop.</p>',
    emptyButton: 'Start shopping',
  },
  hints: {
    noCart: 'Shown on the cart page. Open the cart to see it here.',
    contents: 'Shown while the cart has items.',
    empty: 'Shown when the cart is empty.',
    noThreshold:
      'The free shipping bar shows when your shipping rates offer free shipping above an amount.',
  },
}
