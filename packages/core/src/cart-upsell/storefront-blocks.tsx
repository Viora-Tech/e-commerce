/** SOURCE OF TRUTH: the Cart drawer & upsells app's storefront blocks — WHAT: the "Product offers" app block (quantity breaks and frequently bought together) for a merchant who places it in the theme editor instead of under the buy button / WHY: the manifest (`app.ts`) and the admin editor's client-safe mirror (`commerce.blocks.config.ts`) attach the same array; no database import here, so the editor's browser bundle can import it (`@commerce/core/cart-upsell-blocks`) */

import { ProductOffers } from '@commerce/blocks/app-parts'
import type { DrawerLook, ProductOfferAdd, ProductOffersData } from '@commerce/blocks/cart-upsell'
import type { AppBlockDefinition } from '@commerce/plugins'
import { CART_UPSELL_APP_ID } from './schemas'

export const CART_PRODUCT_OFFERS_BLOCK = `${CART_UPSELL_APP_ID}/ProductOffers`

/** What the product page route hands the block (`appBlockContext.cartOffers`). */
export type CartOffersBlockContext = {
  data: ProductOffersData
  look: DrawerLook
  /** The storefront's server action: re-checks the offer and adds to the cart. */
  onAdd: (add: ProductOfferAdd) => Promise<string | null>
}

type BlockProps = Record<string, unknown> & {
  puck?: { metadata?: { appBlockContext?: { cartOffers?: CartOffersBlockContext | null } } }
}

export const cartUpsellBlocks: AppBlockDefinition[] = [
  {
    type: CART_PRODUCT_OFFERS_BLOCK,
    label: 'Product offers',
    description:
      'Quantity breaks and frequently bought together from the Cart drawer app. They show under Add to cart by themselves; turn that off in the app’s Offers page to place this block instead.',
    icon: 'ShoppingCart',
    fields: {},
    defaultProps: {},
    render: (props: BlockProps) => {
      const ctx = props.puck?.metadata?.appBlockContext?.cartOffers
      return ctx ? <ProductOffers data={ctx.data} look={ctx.look} onAdd={ctx.onAdd} /> : null
    },
  },
]
