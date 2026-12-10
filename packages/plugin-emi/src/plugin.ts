import { definePlugin } from '@commerce/plugins'
import { emiBlocks, emiEmbeds } from './blocks'
import { EMI_PAY_LATER_ID } from './offer'

/**
 * EMI & offers (named "EMI & pay later" until 9 Dec 2026; the id stays): "or ₹X/month with Snapmint EMI · View plans" on product
 * pages, naming the cheapest monthly option across the providers the merchant
 * ticks (Razorpay, Snapmint, Cashfree), with a list of every provider's plans.
 * Razorpay's row loads Razorpay's official Affordability Widget (their hosted
 * script, the merchant's public key id); Snapmint's plans come from the
 * merchant's own Snapmint widget script, read on our server; anything unknown
 * is a simple estimate from `@commerce/core/emi`. Settings live in
 * `store.apps` (no table). Own code; nothing adapted from open source (see
 * docs/open-source-radar.md).
 */
export const emiPlugin = definePlugin({
  id: EMI_PAY_LATER_ID,
  name: 'EMI & offers',
  version: '1.1.0',
  kind: 'builtin',
  category: 'marketing',
  description:
    'Show "or ₹X/month" on product pages with the cheapest EMI from Razorpay, Snapmint or Cashfree, every plan in a list, and the offers a shopper gets on the product.',
  listing: {
    tagline: '"Or ₹X/month" under product prices, with every EMI plan a tap away.',
    highlights: [
      'Names the cheapest monthly option under each price',
      'Razorpay, Snapmint and Cashfree plans in one list',
      'An EMI offers block for product pages',
      'An Offers card: UPI and bank offers, discount codes you pick, free shipping',
    ],
    guide: '/merchant-guide/apps/emi-and-pay-later',
    worksWith: [
      'EMI offers block in your theme',
      'Razorpay, Snapmint or Cashfree, for EMI at checkout',
    ],
    keywords: ['emi', 'pay later', 'bnpl', 'snapmint', 'no cost emi'],
    faq: [
      {
        question: 'What do I need before it shows anything?',
        answer:
          'At least one provider you tick taking payments: Razorpay or Cashfree with EMI turned on at checkout in Settings → Payments, or Snapmint connected. The app’s page shows what each one still needs.',
      },
      {
        question: 'Does it show on every product?',
        answer:
          'Only on products at or above the lowest price you set, ₹1,000 by default. Cheaper products show nothing.',
      },
      {
        question: 'Can I show more than one provider?',
        answer:
          'Yes. Tick each one. The line under the price names the one with the lowest monthly amount, and View plans lists them all.',
      },
      {
        question: 'Where do the plans come from?',
        answer:
          'Razorpay’s list shows Razorpay’s own offers box with your banks and offers. Snapmint’s plans are the ones Snapmint set for your account. When a provider’s own plans are not known, it shows a simple estimate marked “from”.',
      },
    ],
  },
  access: {
    resources: [
      { resource: 'products', level: 'read', why: 'Prices, to show the monthly amount' },
      {
        resource: 'store-settings',
        level: 'read',
        why: 'Your public Razorpay key id for its widget, your Snapmint merchant id for your plans, and your UPI discount and shipping rates for the Offers card',
      },
      {
        resource: 'discounts',
        level: 'read',
        why: 'Automatic discounts and the codes you pick, for the Offers card',
      },
      {
        resource: 'collections',
        level: 'read',
        why: 'Which collections a product is in, for discounts on a collection',
      },
    ],
    summary: 'shows EMI prices',
    shares: [
      {
        when: 'When a shopper opens the plans, with Razorpay ticked',
        what: 'The product price and your public Razorpay key id, to Razorpay’s widget',
      },
      {
        when: 'A few times a day, with Snapmint ticked',
        what: 'Your Snapmint merchant id, to Snapmint, to read your plans',
      },
    ],
  },
  provides: {},
  storefront: { blocks: emiBlocks, embeds: emiEmbeds },
  admin: {
    icon: 'CreditCard',
    // Split from one long Settings page on 10 Dec 2026, in Loyalty's app frame.
    pages: [
      { path: '', title: 'Overview', navLabel: 'Overview', icon: 'BarChart3' },
      { path: 'gateways', title: 'Gateways', navLabel: 'Gateways', icon: 'CreditCard' },
      { path: 'placements', title: 'Placements', navLabel: 'Placements', icon: 'Blocks' },
      { path: 'offers', title: 'Offers', navLabel: 'Offers', icon: 'BadgePercent' },
    ],
  },
})
