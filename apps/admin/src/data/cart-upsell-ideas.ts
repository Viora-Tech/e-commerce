/** Copy for the Cart drawer editor's 31 Dec 2026 settings: picks that close the reward gap, the automatic free gift, the delivery date and the discount on automatic picks. */

export const cartUpsellIdeasContent = {
  gap: {
    label: 'Suggest items that unlock the next reward',
    help: 'While a reward is not reached yet, items in stock whose price covers what is left come first, the nearest price first.',
    title: 'Heading while a reward is left',
    titleHelp: '{remaining} is the amount still to add, {reward} the reward’s name.',
  },
  autoGift: {
    label: 'Add the free gift by itself',
    help: 'When the cart reaches a gift tier, the gift goes in at ₹0 and the shopper can pick its option. It comes out again if the cart drops below the tier. If the shopper removes it, it is not added again.',
  },
  delivery: {
    label: 'Show the delivery date',
    help: 'A line above Checkout with the latest day your delivery estimate promises: your dispatch days and transit days, or the courier’s saved answer for a signed-in shopper’s address. Hidden when the cart has a pre-order.',
    text: 'Delivery date words',
    textHelp: '{date} is the day, like Fri, 3 Jan.',
  },
  autoDiscount: {
    label: 'Discount on suggested products',
    help: 'Off a suggested product when it is bought with something else; its card says “Add for ₹X less”. It covers products your own picks suggest: product picks, approved AI picks and your suggestion rules’ collections.',
    republish: 'Products are read when you publish. Publish again after you change picks or rules.',
  },
}
