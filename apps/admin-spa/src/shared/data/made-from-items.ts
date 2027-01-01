/** The variant page's Made from other items card: a bundle or kit made from other variants. */
export const madeFromContent = {
  heading: 'Made from other items',
  help: 'Sell this variant as a bundle or kit. Each sale takes the items below from their own stock, so it sells only as many as every item covers. Its price stays its own.',
  addItem: 'Add item',
  search: 'Search products or SKUs',
  quantity: 'Quantity',
  remove: 'Remove item',
  /** A component that was deleted; the bundle sells nothing until it is removed or replaced. */
  missing: 'Deleted item',
  save: 'Save items',
  saved: 'Items saved',
  failed: 'Items were not saved',
  empty: 'Not made from other items, so it keeps its own stock.',
  item: (label: string, quantity: string) => `${label} ×${quantity}`,
  /** Shown instead of the stock field on the Inventory card while it is a bundle. */
  madeFrom: (items: string) => `Made from: ${items}.`,
  canSell: (n: string) => `Can sell ${n} now.`,
  /** This variant is an item in other bundles. */
  usedIn: 'Used in:',
  usedInHelp: 'Selling this variant lowers what those bundles can sell, so it keeps its own stock.',
  badQuantity: 'Quantity must be a whole number from 1 to 10,000.',
  tooMany: 'A variant can be made from at most 20 items.',
}
