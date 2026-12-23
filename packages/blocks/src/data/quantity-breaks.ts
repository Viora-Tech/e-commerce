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
  /** Phase 2: the free gift on a tier card. */
  gift: {
    free: 'Free',
    tag: 'Free gift',
    worth: (price: string) => `worth ${price}`,
    unlocks: (n: number, worth: string) => `Unlocks at ${n} · ${worth}`,
    count: (n: number, title: string) => (n > 1 ? `${n} × ${title}` : title),
    outOfStock: 'Gift out of stock',
    pick: (title: string) => `Colour or size of the free ${title}`,
    nextTier: (n: number, title: string) => `Add ${n} more and get ${title} free`,
  },
  /** Phase 2: the paid add-ons under the tiers (never ticked when the page opens). */
  addon: {
    legend: 'Add-ons',
    title: (title: string) => `Add ${title}`,
    tag: 'Add-on deal',
    withAddons: (summary: string, n: number) =>
      n > 0 ? `${summary} + ${n} add-on${n > 1 ? 's' : ''}` : summary,
  },
  /** Phase 2: gift and add-on lines in the cart. */
  cartExtra: {
    free: 'Free',
    giftChip: 'Free gift',
    addonChip: 'Add-on price',
    giftNote: 'Goes away if you drop below the tier',
    remove: (title: string) => `Remove ${title}`,
    moreForGift: (n: number) => `Add ${n} more to get your free gift`,
  },
}
