/** Copy for the Cart drawer app's sticky cart button on the storefront. */

export const cartStickyContent = {
  label: (n: number) => (n === 1 ? 'Open cart, 1 item' : `Open cart, ${n} items`),
}
