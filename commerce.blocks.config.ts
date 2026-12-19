import type { AppBlockSource } from '@commerce/blocks/puck'
import { cartUpsellBlocks } from '@commerce/core/cart-upsell-blocks'
import { loyaltyBlocks, loyaltyEmbeds } from '@commerce/core/loyalty-blocks'
import { preorderBlocks } from '@commerce/core/preorder-block'
import { quantityBreaksBlocks, quantityBreaksEmbeds } from '@commerce/core/quantity-breaks-blocks'
import { affiliateBlocks } from '@commerce/plugin-affiliates/blocks'
import { backInStockBlocks } from '@commerce/plugin-back-in-stock/blocks'
import { emiBlocks, emiEmbeds } from '@commerce/plugin-emi/blocks'
import { reviewsEmbeds } from '@commerce/plugin-reviews/blocks'
import { deliveryCheckerBlocks as delhiveryDeliveryCheckerBlocks } from '@commerce/shipping-delhivery/blocks'
import { deliveryCheckerBlocks as shiprocketDeliveryCheckerBlocks } from '@commerce/shipping-shiprocket/blocks'

/**
 * Client-safe mirror of the app blocks declared on `commerce.config.ts`'s
 * plugins (and the core plugin). The admin's theme editor runs in the
 * browser and cannot import a real `PluginManifest` — those pull in
 * `@commerce/core`'s database driver via `provides`/`hooks` — so it builds
 * its `categories.apps` from this file instead of from `getRegistries()`.
 *
 * Each entry here must mirror one plugin's `id`/`name`/`admin.icon` and the
 * exact same `blocks` array the plugin's own manifest attaches to
 * `storefront.blocks` (imported from the same `./blocks` or
 * `/preorder-block` subpath the manifest itself uses) — there is only one
 * array per app; this file just re-exposes it without the DB-touching
 * imports. Add a plugin here when it ships a block and appears in
 * commerce.config.ts. See docs/plugins.md.
 */
export const APP_BLOCK_SOURCES: AppBlockSource[] = [
  { id: 'core', name: 'Built-in', icon: undefined, blocks: preorderBlocks },
  { id: 'back-in-stock', name: 'Back in stock', icon: 'Bell', blocks: backInStockBlocks },
  { id: 'affiliates', name: 'Affiliates', icon: 'Users', blocks: affiliateBlocks },
  {
    id: 'emi-pay-later',
    name: 'EMI & offers',
    icon: 'CreditCard',
    blocks: emiBlocks,
    embeds: emiEmbeds,
  },
  { id: 'reviews', name: 'Reviews', icon: 'Star', embeds: reviewsEmbeds },
  {
    id: 'loyalty',
    name: 'Loyalty points',
    icon: 'Gift',
    blocks: loyaltyBlocks,
    embeds: loyaltyEmbeds,
  },
  {
    id: 'cart-upsell',
    name: 'Cart drawer & upsells',
    icon: 'ShoppingCart',
    blocks: cartUpsellBlocks,
  },
  {
    id: 'quantity-breaks',
    name: 'Quantity breaks',
    icon: 'BadgePercent',
    blocks: quantityBreaksBlocks,
    embeds: quantityBreaksEmbeds,
  },
  { id: 'delhivery', name: 'Delhivery', icon: 'Truck', blocks: delhiveryDeliveryCheckerBlocks },
  { id: 'shiprocket', name: 'Shiprocket', icon: 'Truck', blocks: shiprocketDeliveryCheckerBlocks },
]
