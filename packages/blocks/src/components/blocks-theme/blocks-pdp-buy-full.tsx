'use client'

import { addWithBreak, buyNowWithBreak } from '../../break-selection'
import { addWithExtras } from '../../product-extras'
import { LIT_BUY } from '../blocks-kit/product-page-styles'
import ProductBuyButtons from '../product-buy-buttons'
import type { ProductNotify } from './blocks-product-scope'
import { useBuyState } from './use-buy-state'

type BlocksPdpBuyFullProps = {
  /** A Stock bar stands above: the "in stock" line under the buttons is left to it. */
  stockShown: boolean
  editing: boolean
}

/** The Back in stock form's own props, apart from the form itself. */
const formProps = ({ Form: _form, ...rest }: ProductNotify, productTitle: string) => ({
  ...rest,
  productTitle,
})

/**
 * Buy buttons with everything the older product page says around them: the countdown to a launch,
 * a pre-order's date, deposit and note, the sold out panel with the Back in stock form, "View
 * cart" after an add, and the mark the floating Add to cart bar watches. Ticked accessories go
 * into the cart with the product.
 */
export default function BlocksPdpBuyFull({ stockShown, editing }: BlocksPdpBuyFullProps) {
  // Hooks
  const {
    product,
    variant,
    quantity,
    setQuantity,
    addToCart,
    buyNow,
    notify,
    selling,
    countdown,
    isPreorder,
    noDispatch,
  } = useBuyState()

  // Early returns
  if (!product) return null

  // Render logic
  const form = notify && formProps(notify, product.title)

  return (
    <div className={LIT_BUY} data-slot="buy-buttons">
      {noDispatch || product.notSoldHere ? null : selling?.aboveBuy}
      <ProductBuyButtons
        product={product}
        variant={variant}
        countdown={countdown}
        isPreorder={isPreorder}
        onAddToCart={
          editing || !addToCart
            ? undefined
            : addWithExtras(product.id, addWithBreak(product.id, addToCart))
        }
        onBuyNow={buyNow && buyNowWithBreak(product.id, buyNow)}
        quantity={quantity}
        onQuantityChange={setQuantity}
        NotifyMe={notify?.Form}
        notifyMeProps={form}
        stockBarShown={stockShown}
        preorderLink={null}
        solid
      />
      {noDispatch ? null : selling?.belowBuy}
    </div>
  )
}
