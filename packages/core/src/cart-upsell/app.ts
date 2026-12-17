/** SOURCE OF TRUTH: the Cart drawer & upsells app manifest — WHAT: the built-in, free cart drawer app (listing, access, admin pages) / WHY: the App Store catalogue, Installed apps and the admin sidebar read apps from manifests; the engine is core (`packages/core/src/cart-upsell/`) because its reward tiers own real discounts in the checkout's discount engine. Free on every plan (absent from `APP_PRICING`). Imported by commerce.config.ts. */
import { definePlugin } from '@commerce/plugins'
import { CART_UPSELL_APP_ID } from './schemas'
import { cartUpsellBlocks } from './storefront-blocks'

/**
 * A cart drawer that sells: a rewards bar whose tiers are real automatic discounts (so the bar
 * and checkout never disagree), upsells, inline variant switching, savings and a footer the
 * merchant arranges, designed in an editor with a live preview. Replaces the theme's own cart
 * drawer and free-shipping bar while it is live.
 */
export const cartUpsellPlugin = definePlugin({
  id: CART_UPSELL_APP_ID,
  name: 'Cart drawer & upsells',
  version: '1.0.0',
  kind: 'builtin',
  category: 'marketing',
  description:
    'A cart drawer that raises order value: a rewards bar with real discounts, upsells, variant switching and savings.',
  listing: {
    tagline: 'A cart drawer with a rewards bar, upsells and savings, set up in two clicks.',
    highlights: [
      'Rewards bar: free shipping, money off or a gift at goals you set, by amount or by items',
      'Every reward is a real discount, so the bar and checkout always show the same price',
      'Upsells picked for you from what goes well together, or your own picks, with an optional discount',
      'Shoppers switch size or colour inside the cart and see what they save',
      'An editor with a live preview on desktop and phone, and five looks to start from',
      'Quantity breaks and frequently bought together on product pages, with real discounts',
      'Add to an order after checkout in one tap: cash on delivery orders pay for it on delivery',
      'A/B test two cart drawers and see opens, adds and added revenue per source',
    ],
    worksWith: ['Discounts', 'Search & discovery recommendations', 'Imported Shopify themes'],
    keywords: [
      'cart drawer',
      'slide cart',
      'upsell',
      'cross-sell',
      'free shipping bar',
      'rewards',
      'aov',
    ],
    faq: [
      {
        question: 'Do I need to create the discounts myself?',
        answer:
          'No. Each reward tier makes its own automatic discount when you publish, and changes it when you change the tier.',
      },
      {
        question: 'What happens to my theme’s cart drawer?',
        answer:
          'While this drawer is live it replaces the theme’s cart drawer and free shipping bar, so shoppers never see two different messages.',
      },
    ],
  },
  access: {
    resources: [
      {
        resource: 'orders',
        level: 'read-write',
        why: 'Reads the shopper’s cart to draw the drawer, and adds the post-purchase item a shopper picks to their unpaid cash on delivery order',
      },
      {
        resource: 'products',
        level: 'read',
        why: 'Shows variants, compare-at prices and upsell products',
      },
      {
        resource: 'discounts',
        level: 'read-write',
        why: 'Makes and updates the automatic discounts behind reward tiers and the upsell offer',
      },
      { resource: 'collections', level: 'read', why: 'Finds upsells from the same collections' },
    ],
    summary: 'adds a cart drawer',
  },
  provides: {},
  storefront: { blocks: cartUpsellBlocks },
  admin: {
    icon: 'ShoppingCart',
    pages: [
      { path: '', title: 'Cart drawer', navLabel: 'Home', icon: 'ShoppingCart' },
      { path: 'carts', title: 'All carts', navLabel: 'Carts', icon: 'ShoppingCart' },
      { path: 'offers', title: 'Offers', navLabel: 'Offers', icon: 'Gift' },
      { path: 'suggestions', title: 'Suggestions', navLabel: 'Suggestions', icon: 'Sparkles' },
      { path: 'suggestions/[id]', title: 'Suggestions' },
      { path: 'discounts', title: 'Discounts', navLabel: 'Discounts', icon: 'BadgePercent' },
      { path: 'discounts/[id]', title: 'Discount' },
      { path: 'sticky-cart', title: 'Sticky cart', navLabel: 'Sticky cart', icon: 'ShoppingCart' },
      { path: 'analytics', title: 'Analytics', navLabel: 'Analytics', icon: 'BarChart3' },
      { path: 'settings', title: 'Settings', navLabel: 'Settings', icon: 'Settings' },
      // The old Help link (Help now sits at the bottom of Settings).
      { path: 'help', title: 'Settings' },
      { path: 'editor', title: 'Cart editor' },
      { path: 'setup', title: 'Set up your cart drawer' },
    ],
  },
})
