/**
 * The Cart drawer app's Discounts page (`cartUpsell.discounts*`): its own discounts as live and
 * draft, the Create discount builder's save (Publish & exit or Save draft), switching one on or
 * off, deleting one, and the Discount combinations every app discount takes. Spread into
 * `cartUpsell.*` by `cart-upsell.ts`. They change prices, so writes need discounts write access.
 */
import {
  AppDiscountFormSchema,
  cartUpsellSettings,
  permissions,
  saveCartUpsellSettings,
} from '@commerce/core'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can } from '../procedures'
import {
  applyAppCombinations,
  deleteAppDiscount,
  getAppDiscount,
  listAppDiscounts,
  saveAppDiscount,
  setAppDiscountLive,
} from '../services/cart-upsell-discounts.service'
import { DiscountCodeTaken } from '../services/discount.service'
import { cartUpsellCtx as ctxOf, requireCartUpsell } from './cart-upsell-guard'

const Id = z.object({ id: z.uuid() })

export const cartUpsellDiscounts = {
  /** Every app discount and the combinations they take. */
  discounts: can(permissions.DISCOUNTS_READ).handler(async ({ context }) => {
    await requireCartUpsell(context)
    const [rows, settings] = await Promise.all([
      listAppDiscounts(context.tx),
      cartUpsellSettings(context.tx, context.scope.storeId),
    ])
    return { discounts: rows, combinesWith: settings.combinesWith }
  }),

  discount: can(permissions.DISCOUNTS_READ)
    .input(Id)
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      const found = await getAppDiscount(context.tx, input.id)
      if (!found) throw new ORPCError('NOT_FOUND', { message: 'Discount not found' })
      return found
    }),

  /** Save the builder: Publish & exit (`publish`) or Save draft. */
  saveDiscount: can(permissions.DISCOUNTS_WRITE)
    .input(z.object({ id: z.uuid().optional(), form: AppDiscountFormSchema, publish: z.boolean() }))
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      const ctx = ctxOf(context)
      const settings = await cartUpsellSettings(ctx.tx, ctx.storeId)
      try {
        return await saveAppDiscount(ctx.tx, ctx.storeId, input, settings)
      } catch (err) {
        if (err instanceof DiscountCodeTaken) {
          throw new ORPCError('CONFLICT', { message: err.message })
        }
        throw err
      }
    }),

  setDiscountLive: can(permissions.DISCOUNTS_WRITE)
    .input(z.object({ id: z.uuid(), live: z.boolean() }))
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      await setAppDiscountLive(context.tx, input.id, input.live)
      return { ok: true }
    }),

  deleteDiscount: can(permissions.DISCOUNTS_WRITE)
    .input(Id)
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      return (await deleteAppDiscount(context.tx, input.id)) ?? { outcome: 'deleted' as const }
    }),

  /** Upcart's Discount combinations, saved and written onto every app discount. */
  saveCombinations: can(permissions.DISCOUNTS_WRITE)
    .input(z.object({ products: z.boolean(), order: z.boolean(), shipping: z.boolean() }))
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      const next = await saveCartUpsellSettings(context.tx, context.scope.storeId, {
        combinesWith: input,
      })
      await applyAppCombinations(context.tx, next.combinesWith)
      return next.combinesWith
    }),
}
