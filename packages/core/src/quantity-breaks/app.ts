/** SOURCE OF TRUTH: the Quantity breaks app manifest — WHAT: the built-in, free quantity breaks app (listing, access, admin pages, storefront block and embed) / WHY: the App Store catalogue, Installed apps and the admin sidebar read apps from manifests; its engine is core (`packages/core/src/quantity-breaks/`) because a deal is a real discount in the checkout's engine. Imported by commerce.config.ts. */
import { definePlugin } from '@commerce/plugins'
import { quantityBreaksAppBar } from './app-bar'
import { QUANTITY_BREAKS_APP_ID } from './schemas'
import { quantityBreaksBlocks, quantityBreaksEmbeds } from './storefront-blocks'

export const quantityBreaksPlugin = definePlugin({
  id: QUANTITY_BREAKS_APP_ID,
  name: 'Quantity breaks',
  version: '1.0.0',
  kind: 'builtin',
  category: 'marketing',
  description:
    'Tier cards on product pages: buy 2, 3 or more and pay less for each, in the cart and at checkout too.',
  listing: {
    tagline: 'Sell 2 or 3 at once with tier cards that lower the price as shoppers add more.',
    highlights: [
      'Up to 6 tiers per deal: percent off, an amount off each, or a set price',
      'Shoppers pick a size and colour for every item, right on the card',
      'One price everywhere: the page, the cart, checkout and the order use the same sum',
      'For picked products, whole collections or everything you sell, with start and end dates',
      'A nudge in the cart: "Add 1 more and save"',
      'See the orders that used a tier and what the extra items brought in',
    ],
    worksWith: ['Discounts', 'Markets', 'Imported Shopify themes'],
    keywords: [
      'quantity breaks',
      'volume discount',
      'bundle',
      'buy more save more',
      'tiers',
      'aov',
    ],
    faq: [
      {
        question: 'Do I need to create a discount as well?',
        answer:
          'No. Each deal makes and updates its own automatic discount, which checkout uses to charge the tier’s price.',
      },
      {
        question: 'Does it work with discount codes?',
        answer:
          'Order and free shipping codes work together with a deal. A code for money off products replaces it, because an order takes one product discount.',
      },
      {
        question: 'What about returns?',
        answer:
          'The order keeps the prices it was placed at. The refund for a returned item has its share of the saving taken off, as with any other discount.',
      },
    ],
  },
  access: {
    resources: [
      {
        resource: 'discounts',
        level: 'read-write',
        why: 'Makes and updates the automatic discount behind each deal',
      },
      { resource: 'products', level: 'read', why: 'Shows prices, sizes and colours on the cards' },
      { resource: 'collections', level: 'read', why: 'Finds the products a deal covers' },
      { resource: 'orders', level: 'read', why: 'Counts the orders that used a tier' },
    ],
    summary: 'adds quantity deals to product pages',
  },
  provides: {},
  appBar: (ctx) => quantityBreaksAppBar(ctx),
  storefront: { blocks: quantityBreaksBlocks, embeds: quantityBreaksEmbeds },
  admin: {
    icon: 'BadgePercent',
    pages: [
      { path: '', title: 'Quantity breaks', navLabel: 'Overview', icon: 'BarChart3' },
      { path: 'deals', title: 'Deals', navLabel: 'Deals', icon: 'BadgePercent' },
      { path: 'deals/[id]', title: 'Deal' },
      { path: 'settings', title: 'Settings', navLabel: 'Settings', icon: 'Settings' },
    ],
  },
})
