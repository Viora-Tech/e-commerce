/**
 * The Cart drawer app's carts list (`cartUpsell.carts*`): every cart with its numbers for a
 * period, making one (from scratch or a layout), duplicating, renaming, deleting, putting one
 * live or taking it off, and starting an A/B test from a draft cart. Spread into `cartUpsell.*`
 * by `cart-upsell.ts`. Going live writes discounts, so it needs discounts write access.
 */
import {
  activateDrawerCart,
  cartUpsellCartStats,
  createDrawerCart,
  DRAWER_LAYOUTS,
  deactivateDrawerCart,
  deleteDrawerCart,
  duplicateDrawerCart,
  listDrawerCarts,
  permissions,
  renameDrawerCart,
  startDrawerCartTest,
} from '@commerce/core'
import { z } from 'zod'
import { can } from '../procedures'
import { asPrecondition, cartUpsellCtx as ctxOf, requireCartUpsell } from './cart-upsell-guard'

const Id = z.object({ id: z.uuid() })
const MAX_RANGE_MS = 366 * 86_400_000

export const cartUpsellCarts = {
  /** Every cart, and each one's opens, orders and added revenue for the period (when given). */
  carts: can(permissions.DISCOUNTS_READ)
    .input(
      z
        .object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() })
        .refine(
          (r) =>
            !r.from ||
            !r.to ||
            (r.to > r.from && r.to.getTime() - r.from.getTime() <= MAX_RANGE_MS),
        )
        .default({}),
    )
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      const ctx = ctxOf(context)
      const { from, to } = input
      // Without a period (the editor's cart switcher) the numbers are skipped.
      const [carts, stats] = await Promise.all([
        listDrawerCarts(ctx),
        from && to ? cartUpsellCartStats(ctx, { from, to }) : Promise.resolve({}),
      ])
      return { carts, stats }
    }),

  createCart: can(permissions.DISCOUNTS_WRITE)
    .input(
      z.object({
        name: z.string().trim().min(1).max(60),
        layout: z.enum(DRAWER_LAYOUTS).nullable().default(null),
      }),
    )
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      return asPrecondition(() => createDrawerCart(ctxOf(context), input))
    }),

  duplicateCart: can(permissions.DISCOUNTS_WRITE)
    .input(Id)
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      return asPrecondition(() => duplicateDrawerCart(ctxOf(context), input.id))
    }),

  renameCart: can(permissions.DISCOUNTS_WRITE)
    .input(z.object({ id: z.uuid(), name: z.string().trim().min(1).max(60) }))
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      await asPrecondition(() => renameDrawerCart(ctxOf(context), input.id, input.name))
      return { ok: true }
    }),

  /** Put a cart live (it becomes the store's cart; its discounts are written). */
  activateCart: can(permissions.DISCOUNTS_WRITE)
    .input(Id)
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      await asPrecondition(() => activateDrawerCart(ctxOf(context), input.id))
      return { ok: true }
    }),

  deactivateCart: can(permissions.DISCOUNTS_WRITE)
    .input(Id)
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      await asPrecondition(() => deactivateDrawerCart(ctxOf(context), input.id))
      return { ok: true }
    }),

  deleteCart: can(permissions.DISCOUNTS_WRITE)
    .input(Id)
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      await asPrecondition(() => deleteDrawerCart(ctxOf(context), input.id))
      return { ok: true }
    }),

  /** The live cart against a draft cart (or a copy of the live one), live at once. */
  createTest: can(permissions.DISCOUNTS_WRITE)
    .input(z.object({ cartId: z.uuid().optional(), percent: z.number().int().min(1).max(99) }))
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      return asPrecondition(() => startDrawerCartTest(ctxOf(context), input))
    }),
}
