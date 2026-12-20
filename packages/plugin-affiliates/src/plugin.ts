import { definePlugin } from '@commerce/plugins'
import { affiliateBlocks } from './blocks'
import { recomputeCommissionForEdit } from './commission-edit'
import {
  applyRefunds,
  approveDueCommissions,
  creditOrder,
  reverseCommission,
  startHold,
  wasDelivered,
} from './commissions'
import { orderLinks } from './enrol'
import { keepOrderTerms } from './order-terms'
import { AFFILIATES_ID } from './settings'
import { loadAffiliateSettings } from './store-settings'

/**
 * Affiliates: a referral program run inside the store. Each approved affiliate gets a `?ref=`
 * link and a personal discount code; an order through either earns a commission that waits
 * for delivery and the return window, is reversed by a cancel, RTO or refund, and is paid by
 * the merchant outside the platform (UPI or a bank bulk-upload file), with TDS worked out.
 * Own code: the open-source referral tools are AGPL or source-available (see
 * docs/research/2026-10-23-affiliate-apps.md).
 */
export const affiliatesPlugin = definePlugin({
  id: AFFILIATES_ID,
  name: 'Affiliates',
  version: '1.1.0',
  kind: 'builtin',
  category: 'marketing',
  description:
    'Run your own affiliate and influencer program: referral links and codes, commissions after delivery, payouts with TDS.',
  listing: {
    tagline:
      'Referral links and codes for creators, paid only on orders that are delivered and kept.',
    highlights: [
      'A link and a discount code per affiliate',
      'Several programs, each with its own rates, order-value levels and signup page',
      'Commission waits for delivery and the return window; cancels, RTO and refunds reverse it',
      'Payouts by UPI or a bank bulk-upload file, with TDS worked out',
      'A signup page and dashboard for affiliates on your store',
      'Share and earn: turn happy buyers into affiliates with one tap',
      'Creatives, a link builder with QR codes, and trends for every affiliate',
    ],
    guide: '/merchant-guide/apps/affiliates',
    worksWith: [
      'Discounts (each affiliate’s code is a normal discount)',
      'Instagram, YouTube and WhatsApp creators',
    ],
    keywords: ['affiliate', 'referral', 'influencer', 'creator', 'commission', 'tds'],
  },
  access: {
    resources: [
      { resource: 'orders', level: 'read', why: 'Credits orders placed through a link or code' },
      {
        resource: 'customers',
        level: 'read-write',
        why: 'Affiliates sign up with their store account; checks orders are not their own',
      },
      { resource: 'discounts', level: 'write', why: 'Makes each affiliate’s personal code' },
      { resource: 'refunds', level: 'read', why: 'Lowers or reverses commission on refunds' },
      { resource: 'visits', level: 'read', why: 'Counts clicks on referral links' },
      {
        resource: 'order-events',
        level: 'read',
        why: 'Reacts when an order is paid, delivered, cancelled or returned',
      },
    ],
    summary: 'tracks referrals',
  },
  provides: {},
  storefront: { blocks: affiliateBlocks },
  // Share and earn: a one-tap invite on the thank-you page and in order emails.
  orderLinks,
  hooks: {
    // Cash on delivery earns at delivery, at the rates of today.
    'order.placed': async (ctx, payload) => {
      await ctx.inStore(async (tx) => {
        const settings = await loadAffiliateSettings(tx, ctx.storeId)
        await keepOrderTerms(tx, ctx.storeId, payload.orderId, settings)
      })
    },
    'order.paid': async (ctx, payload) => {
      const row = await ctx.inStore(async (tx) => {
        const { storeId, settingsSecret } = ctx
        const settings = await loadAffiliateSettings(tx, storeId)
        const credited = await creditOrder(tx, storeId, payload.orderId, settings, settingsSecret)
        // Paid after it was delivered: no delivery event is left to start the hold.
        return credited && (await wasDelivered(tx, payload.orderId))
          ? ((await startHold(tx, payload.orderId, settings)) ?? credited)
          : credited
      })
      if (row && row.status === 'pending') ctx.reportActivity?.('Credited an order to an affiliate')
    },
    // Cash on delivery is paid at the door, so delivery credits too; then the hold starts.
    'order.delivered': async (ctx, payload) => {
      await ctx.inStore(async (tx) => {
        const settings = await loadAffiliateSettings(tx, ctx.storeId)
        await creditOrder(tx, ctx.storeId, payload.orderId, settings, ctx.settingsSecret)
        await startHold(tx, payload.orderId, settings)
        await approveDueCommissions(tx, ctx.storeId, settings)
      })
    },
    'order.cancelled': async (ctx, payload) => {
      await ctx.inStore((tx) => reverseCommission(tx, ctx.storeId, payload.orderId, 'cancelled'))
    },
    // One parcel of several takes only its share; the whole order back reverses it all.
    'order.rto': async (ctx, payload) => {
      await ctx.inStore((tx) => applyRefunds(tx, ctx.storeId, payload.orderId, 'rto'))
    },
    'refund.created': async (ctx, payload) => {
      await ctx.inStore((tx) => applyRefunds(tx, ctx.storeId, payload.orderId))
    },
    // Staff changed the order's items or totals: a pending commission follows, an earned one only drops.
    'order.edited': async (ctx, payload) => {
      await ctx.inStore((tx) => recomputeCommissionForEdit(tx, ctx.storeId, payload.orderId))
    },
  },
  admin: {
    icon: 'Users',
    // UpPromote's menu order (25 Nov 2026): Home, Programs, Affiliates, Referrals, Payments,
    // Motivation, then Settings. Routes are unchanged; only titles and order moved.
    pages: [
      { path: '', title: 'Home', navLabel: 'Home', icon: 'BarChart3' },
      { path: 'programs', title: 'Programs', navLabel: 'Programs', icon: 'Blocks' },
      { path: 'programs/[id]', title: 'Program' },
      { path: 'affiliates', title: 'Affiliates', navLabel: 'Affiliates', icon: 'Users' },
      { path: 'affiliates/[id]', title: 'Affiliate' },
      { path: 'commissions', title: 'Referrals', navLabel: 'Referrals', icon: 'FileText' },
      { path: 'payouts', title: 'Payments', navLabel: 'Payments', icon: 'CreditCard' },
      { path: 'creatives', title: 'Motivation', navLabel: 'Motivation', icon: 'Upload' },
      { path: 'settings', title: 'Settings', navLabel: 'Settings', icon: 'Settings' },
    ],
  },
})
