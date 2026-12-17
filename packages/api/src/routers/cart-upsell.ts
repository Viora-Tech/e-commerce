/**
 * The Cart drawer & upsells app (`cartUpsell.*`): its state, saving the editor's draft, Publish
 * (which writes the reward tiers', the upsell's, the bundles' and the quantity breaks' automatic
 * discounts) and Unpublish, for Version A or the A/B test's Version B, and the products the
 * editor previews with. The A/B test, preview link and analytics are in `cart-upsell-extras.ts`.
 * Publish changes what shoppers pay, so it needs discounts write access.
 */
import {
  cartDrawerState,
  cartDrawerTheme,
  cartPreviewProducts,
  permissions,
  publishCartDrawer,
  saveCartDrawerDraft,
  unpublishCartDrawer,
} from '@commerce/core'
import { z } from 'zod'
import { can, PAGE_SIZE_MAX } from '../procedures'
import { cartUpsellCarts } from './cart-upsell-carts'
import { cartUpsellDiscounts } from './cart-upsell-discounts'
import { cartUpsellExtras } from './cart-upsell-extras'
import { asPrecondition, cartUpsellCtx as ctxOf, requireCartUpsell } from './cart-upsell-guard'
import { cartUpsellSticky } from './cart-upsell-sticky'
import { cartUpsellSuggestions } from './cart-upsell-suggestions'

/** Which drawer: Version A (the default) or the A/B test's Version B. */
const version = z.enum(['a', 'b']).default('a')
/** One cart from the carts list, by id (wins over `version`). */
const cartId = z.uuid().optional()

export const cartUpsellRouter = {
  /** A version's draft and live config, when it was last published, and the A/B test. */
  state: can(permissions.DISCOUNTS_READ)
    .input(z.object({ version, cartId }).default({ version: 'a' }))
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      return asPrecondition(() => cartDrawerState(ctxOf(context), input.version, input.cartId))
    }),

  /** Products for the live preview and the pickers: the ids given, or the newest few. */
  previewProducts: can(permissions.DISCOUNTS_READ)
    .input(z.object({ ids: z.array(z.uuid()).max(PAGE_SIZE_MAX).default([]) }))
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      return cartPreviewProducts(ctxOf(context), input.ids)
    }),

  /** The live theme's colours, font and button corners: the preview paints the drawer in them. */
  themeLook: can(permissions.DISCOUNTS_READ).handler(async ({ context }) => {
    await requireCartUpsell(context)
    return (await cartDrawerTheme(context.tx, context.scope.storeId)).theme
  }),

  /** Save a version's draft (shoppers see nothing until Publish). */
  saveDraft: can(permissions.DISCOUNTS_WRITE)
    .input(z.object({ config: z.unknown(), version, cartId }))
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      return asPrecondition(() =>
        saveCartDrawerDraft(ctxOf(context), input.config, input.version, input.cartId),
      )
    }),

  /** Make a version's draft live (Version A also writes its discounts). */
  publish: can(permissions.DISCOUNTS_WRITE)
    .input(z.object({ version }).default({ version: 'a' }))
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      return asPrecondition(() => publishCartDrawer(ctxOf(context), input.version))
    }),

  /** Take a version off the store (Version A also switches its discounts off and stops B). */
  unpublish: can(permissions.DISCOUNTS_WRITE)
    .input(z.object({ version }).default({ version: 'a' }))
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      await unpublishCartDrawer(ctxOf(context), input.version)
      return { ok: true }
    }),

  ...cartUpsellCarts,
  ...cartUpsellDiscounts,
  ...cartUpsellExtras,
  ...cartUpsellSticky,
  ...cartUpsellSuggestions,
}
