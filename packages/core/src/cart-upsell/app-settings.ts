/** SOURCE OF TRUTH: Cart drawer app settings — WHAT: the store-wide switches kept in `store.apps.settings['cart-upsell']`: how the app's own discounts combine (Upcart's Discount combinations) and the sticky cart button (Upcart's Sticky cart: on/off, icon, position, devices, pages, custom CSS), the drawer's own colours (Settings) and how AI picks suggestions (Suggestions) / WHY: these belong to the store, not to one cart; the storefront reads the sticky button with the live drawer, and every app discount takes the combinations */
import { type StoreTx, store } from '@commerce/db'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { lockStoreApps } from '../apps/locked'
import { appSettingsOf, parseAppsSettings, withAppSettings } from '../apps/settings'
import { type DrawerColours, DrawerColoursSchema } from './drawer-colours'
import { CART_UPSELL_APP_ID } from './schemas'
import { StickySchema } from './sticky-schema'

const CombinesSchema = z.object({
  products: z.boolean().default(false),
  order: z.boolean().default(false),
  shipping: z.boolean().default(false),
})

/** How "Suggestions picked by AI" picks; every switch starts on. */
export const SuggestionSettingsSchema = z.object({
  /** Leave out what the product page says is in the box. */
  leaveOutInBox: z.boolean().default(true),
  /** Tell the AI what was bought together, counting only products still sold. */
  usePastOrders: z.boolean().default(true),
  /** The worker picks for products added later; their picks wait for approval. */
  pickNew: z.boolean().default(true),
})
export type SuggestionSettings = z.infer<typeof SuggestionSettingsSchema>

/** Written field by field (not `.partial()`, which fills defaults in zod 4). */
export const CartUpsellSettingsSchema = z.object({
  combinesWith: CombinesSchema.default(CombinesSchema.parse({})),
  sticky: StickySchema.default(StickySchema.parse({})),
  /** The drawer's own colours (Settings page); absent means the theme's. A bad value reads as absent. */
  colours: DrawerColoursSchema.optional().catch(undefined),
  suggestions: SuggestionSettingsSchema.default(SuggestionSettingsSchema.parse({})),
})
export type CartUpsellSettings = z.infer<typeof CartUpsellSettingsSchema>

/** The store's settings, defaults filled; a bad stored value reads as the defaults. */
export function parseCartUpsellSettings(raw: unknown): CartUpsellSettings {
  const r = CartUpsellSettingsSchema.safeParse(raw ?? {})
  return r.success ? r.data : CartUpsellSettingsSchema.parse({})
}

export async function cartUpsellSettings(
  tx: StoreTx,
  storeId: string,
): Promise<CartUpsellSettings> {
  const [s] = await tx.select({ apps: store.apps }).from(store).where(eq(store.id, storeId))
  return parseCartUpsellSettings(appSettingsOf(parseAppsSettings(s?.apps), CART_UPSELL_APP_ID))
}

/** Save one part (the combinations, the sticky button, the drawer colours or the suggestion switches) under the apps lock. */
export async function saveCartUpsellSettings(
  tx: StoreTx,
  storeId: string,
  patch: { combinesWith?: unknown; sticky?: unknown; colours?: unknown; suggestions?: unknown },
): Promise<CartUpsellSettings> {
  const apps = await lockStoreApps(tx, storeId)
  const now = parseCartUpsellSettings(appSettingsOf(apps, CART_UPSELL_APP_ID))
  const next: CartUpsellSettings = {
    combinesWith:
      patch.combinesWith === undefined
        ? now.combinesWith
        : CombinesSchema.parse(patch.combinesWith),
    sticky: patch.sticky === undefined ? now.sticky : StickySchema.parse(patch.sticky),
    suggestions:
      patch.suggestions === undefined
        ? now.suggestions
        : SuggestionSettingsSchema.parse(patch.suggestions),
  }
  const colours: DrawerColours | undefined =
    patch.colours === undefined ? now.colours : DrawerColoursSchema.parse(patch.colours)
  if (colours) next.colours = colours
  await tx
    .update(store)
    .set({ apps: withAppSettings(apps, CART_UPSELL_APP_ID, next) })
    .where(eq(store.id, storeId))
  return next
}
