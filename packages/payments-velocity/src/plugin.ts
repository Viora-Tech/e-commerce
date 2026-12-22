import { definePlugin } from '@commerce/plugins'
import { velocityFactory } from './velocity'

/** Listed in commerce.config.ts; a store then installs it from Admin → Apps. Not `tested` yet. */
export const velocityPlugin = definePlugin({
  id: 'velocity',
  name: 'Velocity',
  version: '0.1.0',
  kind: 'connection',
  category: 'payments',
  company: 'Velocity',
  description:
    'Pay later at checkout: shoppers pay a small part now and the rest in 3, 4 or 6 easy parts.',
  listing: {
    tagline: 'Pay in 3, 4 or 6 parts at checkout.',
    highlights: [
      'Velocity as its own way to pay at checkout',
      'Shown only to shoppers Velocity would approve',
      'Refunds and part refunds from the order page',
    ],
    worksWith: ['Checkout, beside your payment gateway and COD', 'Refunds from the order page'],
    keywords: ['bnpl', 'pay later', 'pay in 3', 'instalments', 'emi'],
  },
  access: {
    resources: [
      { resource: 'orders', level: 'read', why: 'Order number, total and items, to open the plan' },
      { resource: 'payments', level: 'read-write', why: 'Takes payments and confirms them' },
      { resource: 'refunds', level: 'read-write', why: 'Sends refunds back to the shopper' },
      {
        resource: 'customers',
        level: 'read',
        why: 'Name, email, mobile and delivery address, which Velocity needs to approve the plan',
      },
    ],
    summary: 'takes payments',
    shares: [
      {
        when: 'Sent per payment',
        what: 'Order reference, amount and items, and the shopper’s name, email, mobile and delivery address',
      },
      {
        when: 'Sent at checkout',
        what: 'The shopper’s name, email, mobile and delivery address with the order amount, to ask whether Velocity can offer a plan',
      },
      { when: 'Sent per refund', what: 'Order reference and refund amount' },
    ],
  },
  provides: { payments: [velocityFactory] },
  admin: {
    icon: 'CreditCard',
    pages: [
      { path: '', title: 'Velocity', navLabel: 'Overview', icon: 'CreditCard' },
      { path: 'connect', title: 'Connect Velocity', navLabel: 'Connect', icon: 'Settings' },
    ],
  },
})
