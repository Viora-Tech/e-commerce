import { EmptyState, Icon, Money } from '@commerce/blocks'
import { EmiOffersBlock } from '@commerce/blocks/app-parts'
import { CartBreakNudge } from '@commerce/blocks/quantity-breaks'
import { getCart } from '@commerce/core'
import { applyPaymentAdjustment } from '@commerce/core/adjustment-math'
import { isAbroad } from '@commerce/core/checkout-address'
import { emiOfferFor } from '@commerce/plugin-emi/offer-for'
import { headers } from 'next/headers'
import CartCheckoutLink from '@/components/cart/cart-checkout-link'
import CartNote from '@/components/cart/cart-note'
import DiscountCodeField from '@/components/cart/discount-code-field'
import FreeShippingProgress from '@/components/cart/free-shipping-progress'
import { cartContent as content } from '@/data/cart'
import { readCartId } from '@/lib/cart-cookie'
import { cartDiscountView } from '@/lib/discount-view'
import { editorSampleCart } from '@/lib/editor-sample-cart'
import { storeKeptEmi } from '@/lib/emi-offers'
import { emiConfigWhere } from '@/lib/emi-tiles'
import { MARKET_HEADERS, marketPath } from '@/lib/markets'
import { storeCartMethods, storeUpiDiscount } from '@/lib/payments'
import { priceChangedNote } from '@/lib/price-changed'
import { cartShippingHint } from '@/lib/shipping'
import { storeRead } from '@/lib/store-cache'
import { inStore } from '@/lib/store-context'
import { requestThemeSettings } from '@/lib/store-layout'
import CartLines from './cart-lines'

type CartContentsProps = {
  storeId: string
  /** Items "Buy again" left out (sold out, hidden, not sold here), named above the lines. */
  reorderSkipped?: { titles: string[]; more: number } | undefined
}

/** The shipping row before there is an address: free, free from here, or worked out at checkout. */
function shippingLabel(charged: boolean, freeNow: boolean): string {
  return !charged || freeNow ? content.shippingFree : content.shippingAtCheckout
}

/** The cart template's main section: lines, discount code and summary. */
export default async function CartContents({ storeId, reorderSkipped }: CartContentsProps) {
  // Hooks
  const cartId = await readCartId()
  // The theme editor's canvas: a few products in place of an empty cart.
  const sample = await editorSampleCart(storeId)
  const own = cartId ? await inStore(storeId, (tx) => getCart({ storeId, tx }, cartId)) : null
  const cart = sample ?? own
  const lines = cart?.status === 'open' ? cart.lines : []
  const requestHeaders = await headers()
  // Back to the shop inside the shopper's market (`/ae/collections`), not the default one.
  const collectionsHref = marketPath(
    requestHeaders.get(MARKET_HEADERS.prefix) ?? '',
    '/collections',
  )

  // Early returns
  if (!cart || lines.length === 0) {
    return (
      <section className="section-cart page-width">
        <h1 className="cart-page__title">{content.heading}</h1>
        <EmptyState
          icon="bag"
          title={content.empty.heading}
          body={content.empty.body}
          action={{ label: content.empty.cta, href: collectionsHref }}
        />
      </section>
    )
  }

  // Render logic
  const { cart: cartSettings } = (await requestThemeSettings(storeId)).theme
  const discount = sample ? null : await cartDiscountView(cart)
  const discountPaise = discount?.amountPaise ?? 0
  const total = Math.max(0, cart.subtotalPaise - discountPaise)
  const india = await inStore(storeId, (tx) =>
    cartShippingHint(tx, storeId, sample ? null : cart.id),
  )
  // The hint is India's rates; a market abroad ships on its own zone's rates, priced at checkout.
  const abroad = isAbroad(requestHeaders.get(MARKET_HEADERS.country) ?? 'IN')
  const hint = abroad ? { charged: true, freeAbovePaise: null } : india
  const threshold = discount?.freeShipping ? null : hint.freeAbovePaise
  const freeNow = discount?.freeShipping === true || (threshold !== null && total >= threshold)
  // The price checkout charges by UPI, in whole rupees for whatever percent the store sets. A
  // shopper abroad sees none, as on the product page.
  const upiDiscount = abroad
    ? null
    : await storeRead(storeId, 'upi-discount', (tx) => storeUpiDiscount(tx, storeId))
  const upi = applyPaymentAdjustment(total, upiDiscount)
  const methods = await storeRead(storeId, 'cart-methods', (tx) => storeCartMethods(tx, storeId))
  // EMI & pay later: "or ₹X/month with EMI" under the total (the app's Cart switch, on by
  // default), never waiting on a provider's plans; India only, like the product page.
  const emi = abroad
    ? null
    : emiOfferFor(emiConfigWhere(await storeKeptEmi(storeId), 'cart'), total)
  const paymentLabels = abroad
    ? content.paymentsAbroad
    : methods.flatMap((id) => content.payments[id] ?? [])
  // Subtotal and total agree with the lines' fixed catalog prices in a market (Markets › Catalogs).
  const priced = {
    lines: lines.map((l) => ({
      variantId: l.variantId,
      unitPricePaise: l.unitPricePaise,
      quantity: l.quantity,
      linePaise: l.linePaise,
    })),
    subtotalPaise: cart.subtotalPaise,
  }

  return (
    <section className="section-cart page-width">
      <div className="cart-page__head">
        <a href={collectionsHref} className="cart-page__back" aria-label={content.continueShopping}>
          <Icon name="chevron-down" size={18} />
        </a>
        <h1 className="cart-page__title">
          {content.heading}
          <span className="cart-page__count">
            {content.itemCount(lines.reduce((n, l) => n + l.quantity, 0))}
          </span>
        </h1>
      </div>
      {reorderSkipped && reorderSkipped.titles.length > 0 ? (
        <div
          role="status"
          className="mb-6 flex flex-col gap-2 rounded-[var(--radius-card)] border border-line bg-surface p-4"
        >
          <p className="text-body">{content.reorderSkipped.heading}</p>
          <ul className="list-disc pl-5 text-small text-muted">
            {reorderSkipped.titles.map((title) => (
              <li key={title}>{title}</li>
            ))}
            {reorderSkipped.more > 0 ? (
              <li>{content.reorderSkipped.more(reorderSkipped.more)}</li>
            ) : null}
          </ul>
        </div>
      ) : null}
      <div className="cart-layout">
        <div className="cart-layout__lines">
          <CartBreakNudge nudge={discount?.nudge} className="mb-4!" />
          <CartLines
            lines={lines}
            breaks={discount?.breaks}
            priceChangedNote={priceChangedNote(requestHeaders.get(MARKET_HEADERS.locale))}
          />
        </div>
        <aside className="cart-layout__summary">
          <div className="cart-summary">
            <h2 className="cart-summary__heading">{content.summary}</h2>
            <DiscountCodeField discount={discount} />
            <div className="cart-summary__row">
              <span>{content.subtotal}</span>
              <span>
                <Money paise={cart.subtotalPaise} cart={priced} />
              </span>
            </div>
            {discount?.label && discountPaise > 0 ? (
              <div className="cart-summary__row cart-summary__row--discount">
                <span>{discount.label}</span>
                <span>
                  −<Money paise={discountPaise} />
                </span>
              </div>
            ) : null}
            <div className="cart-summary__row">
              <span>{content.shipping}</span>
              <span>{shippingLabel(hint.charged, freeNow)}</span>
            </div>
            {cartSettings.freeShippingBar && hint.charged && threshold !== null ? (
              <FreeShippingProgress thresholdPaise={threshold} totalPaise={total} />
            ) : null}
            <div className="cart-summary__row cart-summary__row--total">
              <span>{content.total}</span>
              <span>
                <Money paise={total} cart={priced} />
              </span>
            </div>
            {upi.adjustmentPaise < 0 ? (
              <div className="cart-summary__upi">
                <span>
                  {content.upiPay} <Money paise={upi.totalPaise} /> {content.upiWith}
                </span>
                <span className="cart-summary__upi-save">
                  {content.upiSave} <Money paise={-upi.adjustmentPaise} />
                </span>
              </div>
            ) : null}
            {emi ? <EmiOffersBlock context={emi} layout="line" /> : null}
            {cartSettings.orderNote ? <CartNote /> : null}
            <p className="text-caption">
              {abroad ? content.taxesAtCheckoutAbroad : content.taxesAtCheckout}
            </p>
            <CartCheckoutLink className="btn btn--primary cart-summary__checkout">
              {content.checkout}
              <Icon name="arrow-right" size={16} />
            </CartCheckoutLink>
            <ul className="cart-summary__methods" aria-label={content.paymentMethods}>
              {paymentLabels.map((p) => (
                <li key={p} className="cart-summary__method">
                  {p}
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>
      {/* Phones: the total and Check out pinned above the mobile dock, so the button shows on
          first view however long the cart is (section-cart.css hides the summary's own button
          there). `data-chat-tuck` keeps the chat button off it (`lib/launcher-tuck.ts`). */}
      <div className="cart-checkout-bar" data-chat-tuck="">
        <div className="cart-checkout-bar__total">
          <span className="cart-checkout-bar__label">{content.total}</span>
          <span className="cart-checkout-bar__amount">
            <Money paise={total} cart={priced} />
          </span>
        </div>
        <CartCheckoutLink className="btn btn--primary cart-checkout-bar__button">
          {content.checkout}
          <Icon name="arrow-right" size={16} />
        </CartCheckoutLink>
      </div>
    </section>
  )
}
