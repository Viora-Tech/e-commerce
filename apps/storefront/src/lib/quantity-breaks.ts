import 'server-only'
import type { DrawerTheme } from '@commerce/blocks/cart-upsell'
import {
  type BreakProduct,
  breakProduct,
  type QuantityBreakDeal,
} from '@commerce/blocks/quantity-breaks'
import { cartDrawerTheme, dealNow, productDeals, quantityBreaksState } from '@commerce/core'
import type { QuantityBreaksSettings } from '@commerce/core/quantity-breaks'
import { numericId } from '@commerce/core/theme-import'
import type { ProductDetail } from './catalog'
import { storeRead } from './store-cache'

/** What the product page needs to show a product's deal; null without one running now. */
export type ProductBreaks = {
  deal: QuantityBreakDeal
  product: BreakProduct
  /** An imported theme's own colours (and the sign that its buy form is not ours). */
  theme: DrawerTheme | null
}

/**
 * The Quantity breaks app's deal on one product. The deals are cached per store version with
 * their dates and the running one is picked per request, so a start or end acts at once.
 */
export async function productBreaks(
  storeId: string,
  product: ProductDetail,
): Promise<ProductBreaks | null> {
  const deals = await storeRead(storeId, `quantity-breaks|${product.id}`, (tx) =>
    productDeals({ storeId, tx }, product.id),
  )
  const deal = dealNow(deals)
  const shown = deal && breakProduct(product, numericId)
  if (!deal || !shown) return null
  // The same read as the Cart drawer's (`cart-upsell-request.ts`), kept under the same key.
  const look = await storeRead(storeId, 'cart-drawer-theme', (tx) => cartDrawerTheme(tx, storeId))
  return { deal, product: shown, theme: look.liquid ? look.theme : null }
}

/** What the cart shows about a deal (the app's Settings page). */
export async function breaksSettings(storeId: string): Promise<QuantityBreaksSettings> {
  const state = await storeRead(storeId, 'quantity-breaks-settings', (tx) =>
    quantityBreaksState(tx, storeId),
  )
  return state.settings
}
