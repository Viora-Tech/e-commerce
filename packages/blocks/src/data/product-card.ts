/** Fixed strings on the product card (Figma Store / Product card). */
export const productCardContent = {
  quickAdd: 'Quick add',
  chooseOptions: 'Choose options',
  added: 'Added to cart',
  failed: 'Try again',
  soldOut: 'Sold out',
  /** Badge on a card still selling as a pre-order once stock runs out. */
  preorder: 'Pre-order',
  save: (title: string) => `Save ${title} to your wishlist`,
  unsave: (title: string) => `Remove ${title} from your wishlist`,
  /** EMI & pay later app, under the price: the provider's own cheapest plan. */
  emi: (monthly: string) => `or ${monthly}/month with EMI`,
  /** The same when the amount is only worked out from the price. */
  emiFrom: (monthly: string) => `or from ${monthly}/month with EMI`,
} as const
