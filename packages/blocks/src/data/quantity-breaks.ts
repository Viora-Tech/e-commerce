/** SOURCE OF TRUTH: Quantity breaks storefront words — WHAT: every word the tier cards, the buy button and the cart's nudge say / WHY: one place, so the editor's preview and the shop read the same */
export const quantityBreaksContent = {
  heading: 'Buy more, save more',
  /** A tier without its own name. */
  tierName: (n: number) => (n === 1 ? 'Single' : `Pack of ${n}`),
  save: (saved: string) => `Save ${saved}`,
  each: (price: string) => `${price} each`,
  youSave: (saved: string) => `you save ${saved}`,
  soldOut: 'Sold out',
  onlyLeft: (n: number) => `Only ${n} left`,
  onlyLeftOf: (n: number, variant: string) => `Only ${n} left in ${variant}. Pick another one.`,
  pick: (options: string) => `Pick ${options} for each item`,
  and: ' and ',
  item: (n: number) => `Item ${n}`,
  optionOf: (option: string, n: number) => `${option} for item ${n}`,
  wasPrice: 'Usual price',
  add: (n: number, price: string) => `Add ${n} to cart · ${price}`,
  adding: 'Adding…',
  added: 'Added to cart',
  failed: 'Could not add these to your cart. Please try again.',
  soldOutNow: 'One of these has just sold out. Pick another one.',
  changed: 'This offer has just changed. Reload the page to see the new price.',
  /** The sticky bar: "2 pads · Save 10%". */
  summary: (name: string, saved: string | null) => (saved ? `${name} · ${saved}` : name),
  /** In the cart. */
  chip: (items: number, saved: string) => `${items} items · Save ${saved}`,
  nudge: (n: number, product: string | null, saved: string, amount: string | null) =>
    `Add ${n} more${product ? ` ${product}` : ''} and save ${saved}${amount ? ` (${amount} off)` : ''}`,
}
