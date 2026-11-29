/**
 * The Cart drawer app's Sticky cart page (`cartUpsell.stickyCart`, `saveStickyCart`): the
 * floating cart button's settings in `store.apps`. Spread into `cartUpsell.*` by
 * `cart-upsell.ts`. Like the rest of the app, saving needs discounts write access.
 */
import {
  cartUpsellSettings,
  permissions,
  StickySchema,
  saveCartUpsellSettings,
} from '@commerce/core'
import { can } from '../procedures'
import { requireCartUpsell } from './cart-upsell-guard'

export const cartUpsellSticky = {
  stickyCart: can(permissions.DISCOUNTS_READ).handler(async ({ context }) => {
    await requireCartUpsell(context)
    return (await cartUpsellSettings(context.tx, context.scope.storeId)).sticky
  }),

  saveStickyCart: can(permissions.DISCOUNTS_WRITE)
    .input(StickySchema)
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      const next = await saveCartUpsellSettings(context.tx, context.scope.storeId, {
        sticky: input,
      })
      return next.sticky
    }),
}
