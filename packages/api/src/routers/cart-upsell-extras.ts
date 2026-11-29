/**
 * The Cart drawer & upsells app's A/B test (start Version B, its traffic share, end it), the
 * sandbox preview link (a signed link that shows a draft on the storefront for a day without
 * publishing) and the analytics (funnel, added revenue per source, compare period, CSV).
 * Spread into `cartUpsell.*` by `cart-upsell.ts`.
 */
import { loadEnv, settingsSecret } from '@commerce/config'
import {
  cartPreviewToken,
  cartUpsellAnalytics,
  cartUpsellCsv,
  cartUpsellTopProducts,
  createVersionB,
  endVersionB,
  permissions,
  setVersionBTraffic,
  storefrontOriginFor,
} from '@commerce/core'
import { z } from 'zod'
import { can } from '../procedures'
import { asPrecondition, cartUpsellCtx as ctxOf, requireCartUpsell } from './cart-upsell-guard'

/** Longest period the analytics reads at once. */
const MAX_RANGE_MS = 366 * 86_400_000

const Range = z
  .object({
    from: z.coerce.date(),
    to: z.coerce.date(),
    compareFrom: z.coerce.date().optional(),
    compareTo: z.coerce.date().optional(),
    /** Only these carts (the analytics' cart or test picker); every cart when empty. */
    cartIds: z.array(z.uuid()).max(20).optional(),
  })
  .refine((r) => r.to > r.from && r.to.getTime() - r.from.getTime() <= MAX_RANGE_MS, {
    message: 'Pick a period of up to a year',
  })

export const cartUpsellExtras = {
  /** Start an A/B test: Version B as a copy of Version A's draft. */
  startTest: can(permissions.DISCOUNTS_WRITE).handler(async ({ context }) => {
    await requireCartUpsell(context)
    return asPrecondition(() => createVersionB(ctxOf(context)))
  }),

  /** The share of measured visitors who see Version B. */
  setTraffic: can(permissions.DISCOUNTS_WRITE)
    .input(z.object({ percent: z.number().int().min(1).max(99) }))
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      await asPrecondition(() => setVersionBTraffic(ctxOf(context), input.percent))
      return { ok: true }
    }),

  /** End the A/B test; `keep` makes Version B's look Version A's draft first. */
  endTest: can(permissions.DISCOUNTS_WRITE)
    .input(z.object({ keep: z.boolean() }))
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      await endVersionB(ctxOf(context), input.keep)
      return { ok: true }
    }),

  /** A signed link that shows a version's draft on the storefront for a day. */
  previewLink: can(permissions.DISCOUNTS_READ)
    .input(z.object({ version: z.enum(['a', 'b']).default('a'), cartId: z.uuid().optional() }))
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      const { token, expiresAt } = await asPrecondition(() =>
        cartPreviewToken(ctxOf(context), input.version, settingsSecret(), new Date(), input.cartId),
      )
      const origin = await storefrontOriginFor(
        context.tx,
        context.scope.storeId,
        loadEnv(process.env).STOREFRONT_URL,
      )
      return { url: `${origin}/cart-preview?t=${encodeURIComponent(token)}`, expiresAt }
    }),

  /** The funnel and added revenue for a period and the one to compare with. */
  analytics: can(permissions.ANALYTICS_READ)
    .input(Range)
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      return cartUpsellAnalytics(ctxOf(context), input)
    }),

  /** The products the cart's adds sold most of in the period (Top performing products). */
  analyticsTopProducts: can(permissions.ANALYTICS_READ)
    .input(Range)
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      return cartUpsellTopProducts(ctxOf(context), input)
    }),

  /** The period's days and sources as CSV. */
  analyticsCsv: can(permissions.ANALYTICS_READ)
    .input(Range)
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      const { current } = await cartUpsellAnalytics(ctxOf(context), input)
      return { csv: cartUpsellCsv(current) }
    }),
}
