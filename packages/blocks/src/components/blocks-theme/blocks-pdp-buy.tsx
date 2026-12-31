'use client'

import { type MouseEvent, useState, useTransition } from 'react'
import { addWithBreak, buyNowWithBreak, useBreakPick } from '../../break-selection'
import { addingLine } from '../../cart-adding'
import { blocksProductContent as copy } from '../../data/blocks-theme-product'
import { quantityBreaksContent } from '../../data/quantity-breaks'
import { variantOnPreorder } from '../../preorder-state'
import {
  announceCartAddFailed,
  announceCartAdded,
  announceCartAdding,
  trackCommerce,
} from '../../store-actions'
import Icon from '../icon'
import { pickedQuantity, quantityCap } from '../product-quantity'
import { STEPPER_UNDER_BREAKS } from '../quantity-breaks/break-styles'
import BlocksNoProductHint from './blocks-no-product-hint'
import BlocksPdpBuyFull from './blocks-pdp-buy-full'
import BlocksPdpNotify from './blocks-pdp-notify'
import { BUY } from './blocks-pdp-styles'
import { useProductScope } from './blocks-product-scope'
import { BK, BUTTON } from './blocks-theme-styles'

type BlocksPdpBuyProps = {
  showQuantity?: boolean | undefined
  showBuyNow?: boolean | undefined
  /** Add to cart filled (the accent) or outlined (with Buy now filled). */
  addStyle?: 'default' | 'outline' | 'dark' | 'raised' | undefined
  /** Sold out: the Back in stock signup in place of the buttons, where the store has the app. */
  notifyHeading?: string | undefined
  notifyText?: string | undefined
  showNotify?: boolean | undefined
  /** Everything around the buttons too: launch, pre-order, sold out (`blocks-pdp-buy-full.tsx`). */
  full?: boolean | undefined
  /** With `full`: a Stock bar says what is left, so the line under the buttons does not. */
  stockAbove?: boolean | undefined
  editing?: boolean | undefined
}

type State = 'idle' | 'added' | 'failed'

const buttonClass = (look: 'default' | 'outline' | 'dark' | 'raised') =>
  `${BUTTON.base} ${look === 'dark' ? BUY.dark : BUTTON[look]} ${BK.focus}`

const launching = (at: string | null | undefined) => (at ? Date.parse(at) > Date.now() : false)

/**
 * Quantity, Add to cart and Buy it now, on the storefront's own cart and checkout actions (the
 * same ones the older product page calls): Add to cart puts the picked variant and quantity in
 * the cart; Buy it now checks out only them. A sold out, coming soon or not-sold-here product says
 * so on a disabled button. In the editor the buttons are a picture and never add.
 */
export default function BlocksPdpBuy({
  showQuantity = true,
  showBuyNow = true,
  addStyle = 'outline',
  showNotify = false,
  notifyHeading = '',
  notifyText = '',
  full = false,
  stockAbove = false,
  editing = false,
}: BlocksPdpBuyProps) {
  // Hooks
  const { product, variant, quantity, setQuantity, addToCart, buyNow, notify, selling } =
    useProductScope()
  // Quantity breaks app: the tier picked above is what the buttons add, and say.
  const deal = useBreakPick(product?.id, quantity, setQuantity)
  const [state, setState] = useState<State>('idle')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  // Helpers
  const isPreorder = () => (product && variant ? variantOnPreorder(product, variant) : false)
  const picked = () => pickedQuantity(quantity, variant, isPreorder())
  const track = (count: number) => {
    if (!product || !variant) return
    trackCommerce({
      name: 'AddToCart',
      productId: product.id,
      variantId: variant.id,
      valuePaise: deal?.totalPaise ?? (variant.pricePaise ?? 0) * count,
      numItems: deal?.count ?? count,
    })
  }

  // Event handlers
  const handleAdd = (e?: MouseEvent<HTMLElement>) => {
    if (!product || !variant || !addToCart) return
    // Read now: React clears the event's target once the handler returns.
    const button = e?.currentTarget ?? null
    const add = addWithBreak(product.id, addToCart)
    setError(null)
    const count = picked()
    // The Cart drawer opens now with this line; the cart's answer fills in the rest.
    announceCartAdding(addingLine(product, variant, deal?.count ?? count, deal?.totalPaise))
    start(async () => {
      const refused = await add(variant.id, count).catch(() => ({ error: copy.ui.failed }))
      if (refused) {
        setState('failed')
        setError(refused.error || copy.ui.failed)
        announceCartAddFailed({ variantId: variant.id, error: refused.error })
        return
      }
      setState('added')
      announceCartAdded({ button, variantId: variant.id })
      track(count)
    })
  }
  const handleBuy = () => {
    if (!product || !variant || (!buyNow && !addToCart)) return
    const add = addToCart && addWithBreak(product.id, addToCart)
    const buy = buyNow && buyNowWithBreak(product.id, buyNow)
    setError(null)
    const count = picked()
    start(async () => {
      if (buy) {
        const done = await buy(variant.id, count).catch(() => ({ error: copy.ui.failed }))
        if ('error' in done) return setError(done.error || copy.ui.failed)
        track(count)
        window.location.assign(done.href)
        return
      }
      const refused = await add?.(variant.id, count)
      if (refused) return setError(refused.error || copy.ui.failed)
      track(count)
      window.location.assign('/checkout')
    })
  }
  const handleStep = (by: number) => {
    const cap = quantityCap(variant, isPreorder()) ?? 99
    setQuantity(Math.min(cap, Math.max(1, picked() + by)))
    setState('idle')
  }

  // Early returns
  if (!product) return editing ? <BlocksNoProductHint /> : null
  if (full) return <BlocksPdpBuyFull stockShown={stockAbove} editing={editing} />

  // Render logic
  const preorder = isPreorder()
  const count = picked()
  const blocked = product.notSoldHere
    ? copy.ui.notSoldHere
    : launching(product.launchAt)
      ? copy.ui.comingSoon
      : !variant
        ? copy.ui.unavailable
        : !variant.purchasable
          ? copy.ui.soldOut
          : null
  const inert = editing || !addToCart
  const signup = showNotify && notify && blocked === copy.ui.soldOut
  const addLabel =
    state === 'added'
      ? copy.ui.added
      : pending
        ? copy.ui.adding
        : preorder && product.preorder?.buttonLabel
          ? product.preorder.buttonLabel
          : deal
            ? quantityBreaksContent.add(deal.count, deal.total)
            : copy.ui.addToCart
  const cap = quantityCap(variant, preorder)
  /** The tall looks: icons in place of signs, and a cart on the button. */
  const dark = addStyle === 'dark' || addStyle === 'raised'
  const raised = addStyle === 'raised'
  const glyph = raised ? 14 : 16
  const step = dark ? `${BUY.step} ${BUY.stepTall}` : BUY.step

  return signup ? (
    <BlocksPdpNotify heading={notifyHeading} text={notifyText} compact={raised} />
  ) : (
    <div className={BUY.root} data-slot="buy-buttons">
      {blocked || preorder ? null : selling?.aboveBuy}
      <div className={BUY.row}>
        {showQuantity && !blocked ? (
          <fieldset
            className={`${BUY.stepper} ${dark ? BUY.pill : ''} ${STEPPER_UNDER_BREAKS}`}
            aria-label={copy.ui.quantity}
          >
            <button
              type="button"
              className={step}
              aria-label={copy.ui.decrease}
              disabled={count <= 1}
              onClick={() => handleStep(-1)}
            >
              {dark ? <Icon name="minus" size={glyph} /> : '−'}
            </button>
            <output
              className={dark ? `${BUY.count} ${BUY.countTall}` : BUY.count}
              aria-live="polite"
            >
              {count}
            </output>
            <button
              type="button"
              className={step}
              aria-label={copy.ui.increase}
              disabled={cap !== undefined && count >= cap}
              onClick={() => handleStep(1)}
            >
              {dark ? <Icon name="plus" size={glyph} /> : '+'}
            </button>
          </fieldset>
        ) : null}
        <button
          type="button"
          className={`${buttonClass(blocked && !dark ? 'outline' : addStyle)} ${BUY.grow}`}
          disabled={Boolean(blocked) || pending || Boolean(deal?.problem)}
          onClick={inert ? undefined : handleAdd}
          aria-live="polite"
        >
          {dark && !blocked ? <Icon name="cart" size={raised ? 18 : 16} /> : null}
          {blocked ?? addLabel}
        </button>
      </div>
      {showBuyNow && !blocked && !preorder ? (
        <button
          type="button"
          className={`${buttonClass(addStyle === 'outline' ? 'default' : 'outline')} ${BUY.full}`}
          disabled={pending || Boolean(deal?.problem)}
          onClick={inert ? undefined : handleBuy}
        >
          {copy.ui.buyNow}
        </button>
      ) : null}
      {error ? (
        <p className={`m-0 ${BUY.error}`} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}
