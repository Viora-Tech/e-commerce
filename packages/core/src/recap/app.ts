/** SOURCE OF TRUTH: the Year recap app manifest — WHAT: the built-in, free Year recap app (listing, access, admin page) / WHY: the App Store catalogue, Installed apps and the admin sidebar read apps from manifests; its engine is core (`packages/core/src/recap/`) because it reads orders and makes codes in the store's own discounts engine. Imported by commerce.config.ts. */
import { definePlugin } from '@commerce/plugins'
import { YEAR_RECAP_APP_ID } from './schemas'

export const yearRecapPlugin = definePlugin({
  id: YEAR_RECAP_APP_ID,
  name: 'Year recap',
  version: '1.0.0',
  kind: 'builtin',
  category: 'marketing',
  description:
    'A personal look back at the year for every customer, with their top gear, favourite brand and a thank-you code. Nothing is sent until you press Send and confirm.',
  listing: {
    tagline: 'Each customer’s year with your shop, as a short story they can share.',
    highlights: [
      'A private story per customer: orders, most-bought product, favourite brand, shopping hour',
      'A shorter, warmer story for customers who ordered once',
      'A one-use thank-you code per customer, made when you send',
      'Share cards for Instagram and WhatsApp status, with no money on them',
      'Sent by email and WhatsApp only to customers who said yes',
    ],
    worksWith: ['Discounts', 'Loyalty points', 'The WhatsApp app'],
    keywords: ['year in review', 'wrapped', 'recap', 'thank you', 'retention'],
    faq: [
      {
        question: 'Does it show how much a customer spent?',
        answer:
          'No. Slides show orders, items, brands and times. Savings from discount codes show only on the customer’s private page, never on share cards.',
      },
      {
        question: 'Who can open a recap?',
        answer:
          'Only someone with the customer’s private link. Links open without signing in and stop working on the end date you set.',
      },
    ],
  },
  access: {
    resources: [
      {
        resource: 'orders',
        level: 'read',
        why: 'Counts each customer’s orders and items in the year',
      },
      {
        resource: 'products',
        level: 'read',
        why: 'Shows the most-bought product, its photo and brand',
      },
      {
        resource: 'customers',
        level: 'read',
        why: 'First names and who said yes to emails and WhatsApp',
      },
      {
        resource: 'discounts',
        level: 'write',
        why: 'Makes one thank-you code per customer when the recap is sent',
      },
    ],
    summary: 'sends each customer their year in review',
  },
  provides: {},
  admin: {
    icon: 'Gift',
    pages: [{ path: '', title: 'Year recap', navLabel: 'Settings', icon: 'Settings' }],
  },
})
