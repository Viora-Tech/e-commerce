'use client'

import { formatCountdown, formatInZone } from '@commerce/dates'
import {
  type ComponentType,
  type CSSProperties,
  type MouseEvent,
  useEffect,
  useState,
  useTransition,
} from 'react'
import { useBreakPick } from '../break-selection'
import { quantityBreaksContent } from '../data/quantity-breaks'
import { mainProductContent as copy } from '../data/zero-drift/main-product'
import { useFormatPaise } from '../money-format'
import { safeHref } from '../slot-types'
import { addingLine } from '../cart-adding'
import {
  type AddToCart,
  announceCartAddFailed,
  announceCartAdded,
  announceCartAdding,
  type BuyNow,
  trackCommerce,
} from '../store-actions'
import type { NotifyMeFormProps, ProductDetail } from '../types'
import { useReducedMotion } from '../use-reduced-motion'
import Icon from './icon'
import { quantityCap as capFor, pickedQuantity as capQuantity } from './product-quantity'
import { STEPPER_UNDER_BREAKS } from './quantity-breaks/break-styles'
import QuantityInput from './quantity-input'

type ProductBuyButtonsProps = {
  product: ProductDetail
  variant: ProductDetail['variants'][number] | undefined
  /** Milliseconds until launch; above zero the button is locked with a countdown. */
  countdown: number
  isPreorder: boolean
  onAddToCart?: AddToCart | undefined
  /**
   * Buy it now in a cart of its own (the shopper's cart stays as it was). Without it Buy it now
   * adds to the cart and opens `/checkout`, as before.
   */
  onBuyNow?: BuyNow | undefined
  /**
   * The picked quantity, when the buy box keeps it (so the EMI sheet buys the same number);
   * left out, the buttons keep their own.
   */
  quantity?: number | undefined
  onQuantityChange?: ((quantity: number) => void) | undefined
  NotifyMe?: ComponentType<NotifyMeFormProps> | undefined
  notifyMeProps?: Omit<NotifyMeFormProps, 'variantId'> | undefined
  /** With the stock bar on, the in-stock lines are its job; this keeps only sold-out/pre-order. */
  stockBarShown: boolean
  /** The pre-order updates page, linked under the button on a pre-order; null hides it. */
  preorderLink: string | null
  /** The imported theme's look: Add to cart filled with a cart icon, Buy it now in outline. */
  solid?: boolean | undefined
}

const ui = copy.ui

/**
 * An imported theme's sticky bar says "Add to cart": on Shopify the pre-order app's script
 * relabels it, here the page does. The theme's own script reads `data-add-label`. Null leaves
 * the bar alone.
 */
function useStickyPreorderLabel(label: string | null) {
  useEffect(() => {
    if (!label) return
    const bars = [...document.querySelectorAll<HTMLElement>('[data-sticky-atc-label]')]
    const before = bars.map((bar) => bar.dataset.addLabel)
    for (const bar of bars) {
      bar.dataset.addLabel = label
      bar.textContent = label
    }
    return () => {
      bars.forEach((bar, i) => {
        const previous = before[i]
        if (previous === undefined) return
        bar.dataset.addLabel = previous
        bar.textContent = previous
      })
    }
  }, [label])
}

// The `buy_buttons` block: snippets/buy-buttons.liquid plus our launch countdown, pre-order
// notes (ship date, deposit split) and, for a sold-out variant, the theme's sold-out panel
// (snippets/product-notify) with the back-in-stock form in place of the buttons. Laid out
// as Figma Section / Product (705:122778): the quantity beside an outline Add to cart, then a
// full-width Buy it now that adds and goes straight to checkout.
export default function ProductBuyButtons({
  product,
  variant,
  countdown,
  isPreorder,
  onAddToCart,
  onBuyNow,
  quantity,
  onQuantityChange,
  NotifyMe,
  notifyMeProps,
  stockBarShown,
  preorderLink,
  solid = false,
}: ProductBuyButtonsProps) {
  // Hooks
  const formatPaise = useFormatPaise()
  const [pending, startTransition] = useTransition()
  const [added, setAdded] = useState(false)
  const [ownQuantity, setOwnQuantity] = useState(1)
  // Why the cart refused the add (a pre-order campaign keeping pre-orders apart, #143).
  const [refusal, setRefusal] = useState<string | null>(null)
  // Set once Buy it now heads to checkout: the button stays off while the page changes, so a
  // second click on a slow load does not add the item again.
  const [leaving, setLeaving] = useState(false)
  const reduceMotion = useReducedMotion()
  // Quantity breaks app: the tier picked above is what the buttons add, and say.
  const deal = useBreakPick(product.id, quantity ?? ownQuantity, onQuantityChange ?? setOwnQuantity)
  useStickyPreorderLabel(isPreorder ? (product.preorder?.buttonLabel ?? ui.preorderLabel) : null)

  // Helpers
  const setQuantity = (n: number) => (onQuantityChange ?? setOwnQuantity)(n)
  // The most the picker allows: stock, or on a pre-order with a limit the stock plus the room left.
  const quantityCap = (): number | undefined => capFor(variant, isPreorder)
  // A quantity picked on another variant never goes past this one's cap.
  const pickedQuantity = () => capQuantity(quantity ?? ownQuantity, variant, isPreorder)

  const reportAdd = (variantId: string, pricePaise: number | null) =>
    trackCommerce({
      name: 'AddToCart',
      productId: product.id,
      variantId,
      valuePaise: deal?.totalPaise ?? (pricePaise ?? 0) * pickedQuantity(),
      numItems: deal?.count ?? pickedQuantity(),
    })

  // Event handlers
  const handleAdd = (e?: MouseEvent<HTMLElement>) => {
    if (!variant || !onAddToCart) return
    // Read now: React clears the event's target once the handler returns.
    const button = e?.currentTarget ?? null
    setRefusal(null)
    // The Cart drawer opens now with this line; the cart's answer fills in the rest.
    announceCartAdding(
      addingLine(product, variant, deal?.count ?? pickedQuantity(), deal?.totalPaise),
    )
    startTransition(async () => {
      const refused = await onAddToCart(variant.id, pickedQuantity()).catch(() => ({
        error: '',
      }))
      if (refused) {
        setRefusal(refused.error || null)
        announceCartAddFailed({ variantId: variant.id, error: refused.error })
        return
      }
      reportAdd(variant.id, variant.pricePaise)
      announceCartAdded({ button, variantId: variant.id })
      setAdded(true)
      setTimeout(() => setAdded(false), 2000)
    })
  }

  const handleBuyNow = () => {
    if (!variant || !onAddToCart || leaving) return
    setLeaving(true)
    setRefusal(null)
    startTransition(async () => {
      // Shopify's Buy it now: only this item, in a cart of its own.
      if (onBuyNow) {
        let href: string
        try {
          const done = await onBuyNow(variant.id, pickedQuantity())
          if ('error' in done) {
            setLeaving(false)
            setRefusal(done.error)
            return
          }
          href = done.href
        } catch (err) {
          setLeaving(false)
          throw err
        }
        reportAdd(variant.id, variant.pricePaise)
        window.location.assign(href)
        return
      }
      try {
        const refused = await onAddToCart(variant.id, pickedQuantity())
        if (refused) {
          setLeaving(false)
          setRefusal(refused.error)
          return
        }
      } catch (err) {
        setLeaving(false)
        throw err
      }
      reportAdd(variant.id, variant.pricePaise)
      window.location.assign('/checkout')
    })
  }

  // Render logic
  const launching = countdown > 0
  const preorder = product.preorder
  const deposit = isPreorder ? preorder?.depositPreview : null
  // Listed before its price is set (#913): not sold, and not "sold out" either.
  const unpriced = variant != null && variant.pricePaise == null
  // The shopper's market sells from a catalog that leaves this product out (Markets › Catalogs).
  const notSoldHere = Boolean(product.notSoldHere)
  const buyLabel = notSoldHere
    ? ui.notSoldHere
    : launching
      ? ui.launchingIn(formatCountdown(countdown))
      : unpriced
        ? ui.priceComingSoon
        : !variant?.purchasable
          ? ui.soldOut
          : added
            ? ui.added
            : isPreorder
              ? (preorder?.buttonLabel ?? ui.preorderLabel)
              : deal
                ? quantityBreaksContent.add(deal.count, deal.total)
                : ui.addToCart
  // Sold out and not on pre-order: the panel takes the buy buttons' place (the theme's
  // snippets/product-notify), with the back-in-stock form when the app is installed.
  const soldOut =
    !notSoldHere &&
    Boolean(variant) &&
    !variant?.purchasable &&
    !isPreorder &&
    !launching &&
    !unpriced
  const allSoldOut = soldOut && product.variants.every((v) => !v.purchasable)
  const notify = soldOut && variant && NotifyMe && notifyMeProps ? variant.id : null
  // The store's pre-order note (#936) says it all under the button, as Shopify's pre-order apps
  // do; "Available for pre-order" stands in only when there is none.
  const preorderNote = isPreorder && !launching ? (preorder?.note ?? null) : null
  const availability = isPreorder
    ? preorderNote
      ? ''
      : ui.availablePreorder
    : !variant || variant.available <= 0
      ? ''
      : stockBarShown
        ? ''
        : variant.available > 5
          ? ui.inStockShips
          : ui.onlyLeft(variant.available)
  // "Only 3 left" is the one availability line that reads as urgent (red); the rest are status.
  const unitsLeft = variant?.available ?? 0
  const lowStock = !isPreorder && !stockBarShown && unitsLeft > 0 && unitsLeft <= 5
  const updatesHref = isPreorder && preorderLink ? safeHref(preorderLink) : null
  // A plain sale (not a launch countdown or a pre-order) gets Buy it now; a pre-order gets the
  // quantity too (#939), capped at the stock and pre-order room left when the limit is set.
  const sellable = Boolean(variant?.purchasable) && !launching && !unpriced
  const buyable = sellable && !isPreorder
  const maxQuantity = quantityCap()
  // A pre-order campaign's words and colours (#144); the theme's own without one.
  const colours = isPreorder ? (preorder?.colours ?? null) : null
  const badgeText = isPreorder ? (preorder?.badgeText ?? null) : null
  const preorderPrice = isPreorder ? (preorder?.preorderPricePaise ?? null) : null
  const buttonStyle =
    colours && (colours.buttonBackground || colours.buttonText)
      ? ({
          ...(colours.buttonBackground ? { '--preorder-button-bg': colours.buttonBackground } : {}),
          ...(colours.buttonText ? { '--preorder-button-text': colours.buttonText } : {}),
        } as CSSProperties)
      : undefined
  const buttonColourClass = [
    colours?.buttonBackground ? 'bg-(--preorder-button-bg) border-(--preorder-button-bg)' : '',
    colours?.buttonText ? 'text-(--preorder-button-text)' : '',
  ]
    .filter(Boolean)
    .join(' ')
  const badgeStyle = {
    ...(colours?.badgeBackground ? { '--preorder-badge-bg': colours.badgeBackground } : {}),
    ...(colours?.badgeText ? { '--preorder-badge-text': colours.badgeText } : {}),
  } as CSSProperties
  const badgeColourClass = [
    colours?.badgeBackground ? 'bg-(--preorder-badge-bg)' : '',
    colours?.badgeText ? 'text-(--preorder-badge-text)' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div className="product-info__buy">
      {launching ? (
        <p
          className={`product-info__launch text-small${reduceMotion ? '' : ' product-info__launch--animate'}`}
          aria-live="polite"
        >
          {ui.launches}{' '}
          {formatInZone(product.launchAt as string, { dateStyle: 'medium', timeStyle: 'short' })}
        </p>
      ) : null}
      {badgeText ? (
        <span
          className={`status-chip product-info__preorder-badge ${badgeColourClass}`}
          style={badgeStyle}
        >
          {badgeText}
        </span>
      ) : null}
      {preorderPrice != null ? (
        <p className="product-info__preorder-price text-small">
          {ui.preorderPrice(formatPaise(preorderPrice))}
        </p>
      ) : null}
      {isPreorder && preorder?.shipDate ? (
        <p className="product-info__preorder-ship text-small">
          {ui.expectedToShip} {formatInZone(preorder.shipDate, { dateStyle: 'medium' })}
        </p>
      ) : null}
      {deposit ? (
        <p className="product-info__preorder-deposit text-small">
          {ui.deposit(formatPaise(deposit.payNowPaise), formatPaise(deposit.payLaterPaise))}
        </p>
      ) : null}
      {deposit && preorder?.nonRefundableDepositDays ? (
        <p className="product-info__preorder-deposit text-small">
          {ui.nonRefundable(preorder.nonRefundableDepositDays)}
        </p>
      ) : null}
      {notSoldHere ? (
        <div className="product-notify" data-buy-buttons>
          <div className="product-notify__head">
            <p className="product-notify__heading h4">{ui.notSoldHereHeading}</p>
            <p className="product-notify__text text-body">{ui.notSoldHereText}</p>
          </div>
        </div>
      ) : soldOut ? (
        <div className="product-notify product-notify--sold-out" data-buy-buttons>
          <div className="product-notify__head">
            <span className="status-chip status-chip--out">
              <span className="status-chip__dot" aria-hidden="true" />
              {ui.soldOut}
            </span>
            <p className="product-notify__heading h4">{ui.soldOutHeading}</p>
            <p className="product-notify__text text-body">
              {notify
                ? allSoldOut
                  ? ui.soldOutAllNotify
                  : ui.soldOutOneNotify
                : allSoldOut
                  ? ui.soldOutAll
                  : ui.soldOutOne}
            </p>
          </div>
          {notify && NotifyMe && notifyMeProps ? (
            <NotifyMe
              key={notify}
              variantId={notify}
              variantTitle={variant?.title}
              {...notifyMeProps}
            />
          ) : null}
        </div>
      ) : (
        <div className="buy-buttons" data-buy-buttons>
          <div className="buy-buttons__row">
            {sellable ? (
              <QuantityInput
                value={pickedQuantity()}
                onChange={setQuantity}
                max={maxQuantity}
                disabled={pending}
                className={`buy-buttons__quantity ${STEPPER_UNDER_BREAKS}`}
              />
            ) : null}
            <button
              type="button"
              className={`btn ${buyable && !solid ? 'btn--secondary' : 'btn--primary'} buy-buttons__submit${pending ? ' is-loading' : ''}${isPreorder ? ' buy-buttons__submit--preorder' : ''} ${buttonColourClass}`}
              style={buttonStyle}
              disabled={
                !variant?.purchasable ||
                unpriced ||
                launching ||
                pending ||
                !onAddToCart ||
                Boolean(deal?.problem)
              }
              onClick={handleAdd}
            >
              {solid ? <Icon name="cart" size={18} /> : null}
              <span className="btn__label">{buyLabel}</span>
            </button>
          </div>
          {buyable ? (
            <button
              type="button"
              className={`btn ${solid ? 'btn--secondary' : 'btn--primary'} buy-buttons__buy-now`}
              disabled={pending || leaving || !onAddToCart || Boolean(deal?.problem)}
              onClick={handleBuyNow}
            >
              <span className="btn__label">{ui.buyNow}</span>
            </button>
          ) : null}
          {added ? (
            <a href="/cart" className="buy-buttons__view-cart text-small">
              {ui.viewCart}
            </a>
          ) : null}
          {refusal ? (
            <p className="buy-buttons__refusal text-small" role="alert">
              {refusal}
            </p>
          ) : null}
        </div>
      )}
      {preorderNote ? (
        <p className="product-info__preorder-note text-small">{preorderNote}</p>
      ) : null}
      {!launching && variant && availability ? (
        <p
          className={`buy-buttons__availability text-small${lowStock ? ' buy-buttons__availability--low' : ''}`}
        >
          {availability}
        </p>
      ) : null}
      {updatesHref ? (
        <a href={updatesHref} className="product-info__preorder-link text-small">
          {ui.preorderUpdates}
          <Icon name="arrow" size={14} />
        </a>
      ) : null}
    </div>
  )
}
