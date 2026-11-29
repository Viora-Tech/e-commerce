import 'server-only'
import type { DrawerLook, DrawerTheme, ProductOffersData } from '@commerce/blocks/cart-upsell'
import { productOffersView } from '@commerce/core'
import { requestCartDrawer } from './cart-upsell-request'
import { storeRead } from './store-cache'
import { inStore } from './store-context'

export type ProductCartOffers = {
  data: ProductOffersData
  /** The drawer's look, so the offers match it. */
  look: DrawerLook
  /** An imported theme's colours (null on our themes). */
  theme: DrawerTheme | null
  /** Under the buy button by themselves (else only where the merchant placed the app block). */
  autoPlace: boolean
}

/**
 * The Cart drawer & upsells app's offers on one product's page (quantity breaks, frequently
 * bought together), priced on the server; null when the app is not live or the product has
 * none. Cached per store version and drawer version; a preview link's draft is read fresh.
 */
export async function productCartOffers(
  storeId: string,
  productId: string,
): Promise<ProductCartOffers | null> {
  const drawer = await requestCartDrawer(storeId)
  if (!drawer) return null
  const po = drawer.config.productOffers
  if (po.bundles.length === 0 && po.breaks.length === 0) return null
  const read = (tx: Parameters<Parameters<typeof inStore>[1]>[0]) =>
    productOffersView({ storeId, tx }, drawer.config, productId)
  const data = drawer.preview
    ? await inStore(storeId, read)
    : await storeRead(storeId, `cart-offers|${drawer.drawerId}|${productId}`, read)
  return data ? { data, look: drawer.config, theme: drawer.theme, autoPlace: po.autoPlace } : null
}
