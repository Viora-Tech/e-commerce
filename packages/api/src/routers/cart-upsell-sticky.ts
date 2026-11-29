/**
 * The Cart drawer app's store-wide settings in `store.apps`: the Sticky cart page
 * (`cartUpsell.stickyCart`, `saveStickyCart`, the floating cart button) and the Settings page's
 * drawer colours (`cartUpsell.drawerColours`, `saveDrawerColours`). Spread into `cartUpsell.*` by
 * `cart-upsell.ts`. Like the rest of the app, saving needs discounts write access.
 */
import {
  cartDrawerTheme,
  cartUpsellSettings,
  DrawerColoursSchema,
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

  /** The saved drawer colours (null until first saved) and the theme's own colours. */
  drawerColours: can(permissions.DISCOUNTS_READ).handler(async ({ context }) => {
    await requireCartUpsell(context)
    const [settings, look] = await Promise.all([
      cartUpsellSettings(context.tx, context.scope.storeId),
      cartDrawerTheme(context.tx, context.scope.storeId),
    ])
    return { colours: settings.colours ?? null, theme: look.base }
  }),

  saveDrawerColours: can(permissions.DISCOUNTS_WRITE)
    .input(DrawerColoursSchema)
    .handler(async ({ context, input }) => {
      await requireCartUpsell(context)
      const next = await saveCartUpsellSettings(context.tx, context.scope.storeId, {
        colours: input,
      })
      return next.colours ?? null
    }),
}
