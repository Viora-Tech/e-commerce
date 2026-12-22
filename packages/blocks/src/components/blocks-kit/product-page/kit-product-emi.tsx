'use client'

import type { EmiPayChoice } from '../../../app-blocks/emi-offers-types'
import { emiBuyBlock } from '../../../app-blocks/emi-offers-view'
import { addWithBreak, buyNowWithBreak } from '../../../break-selection'
import { kitProductContent as copy } from '../../../data/kit-added/product'
import { trackCommerce } from '../../../store-actions'
import BlocksCardHint from '../../blocks-theme/blocks-card-hint'
import { useBuyState } from '../../blocks-theme/use-buy-state'
import { pickedQuantity } from '../../product-quantity'

type KitProductEmiProps = { editing: boolean }

/**
 * The EMI & offers app's strip for the picked variant's price, with its sheet of plans ("Buy with
 * EMI" checks out only this item, as on the older product page). Drawn only where the
 * theme's EMI offers embed shows it under the price.
 */
export default function KitProductEmi({ editing }: KitProductEmiProps) {
  // Hooks
  const { product, variant, quantity, addToCart, buyNow, selling, isPreorder, launching } =
    useBuyState()

  // Event handlers
  const handleBuy = async (choice: EmiPayChoice) => {
    if (!product || !variant || !addToCart) return { error: 'unavailable' }
    const count = pickedQuantity(quantity, variant, isPreorder)
    const done = buyNow
      ? await buyNowWithBreak(product.id, buyNow)(variant.id, count, choice)
      : await addWithBreak(product.id, addToCart)(variant.id, count)
    if (!done || !('error' in done))
      trackCommerce({
        name: 'AddToCart',
        productId: product.id,
        variantId: variant.id,
        valuePaise: (variant.pricePaise ?? 0) * count,
        numItems: count,
      })
    return done
  }

  // Early returns
  const Strip = selling?.UnderPrice
  if (!Strip) return editing ? <BlocksCardHint text={copy.hints.emi} /> : null
  if (!product || variant?.pricePaise == null) return null

  // Render logic
  // "Buy with EMI" buys what Buy it now or Pre-order would (a pre-order too); off, with the
  // reason, otherwise.
  const blocked = emiBuyBlock({
    notSoldHere: product.notSoldHere,
    launching,
    pricePaise: variant.pricePaise,
    purchasable: variant.purchasable,
  })

  return (
    // The strip brings 0.75rem above it; under a price that is all it needs.
    <div className="-mt-5! w-full empty:hidden">
      <Strip
        pricePaise={variant.pricePaise}
        onBuy={addToCart && !blocked ? handleBuy : undefined}
        buyBlocked={addToCart ? blocked : null}
      />
    </div>
  )
}
