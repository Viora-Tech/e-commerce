import { EmptyState } from '@commerce/blocks'
import { getCart } from '@commerce/core'
import { applyPaymentAdjustment } from '@commerce/core/adjustment-math'
import { isAbroad } from '@commerce/core/checkout-address'
import { emiOfferFor } from '@commerce/plugin-emi/offer-for'
import { headers } from 'next/headers'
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
import CartContentsView from './cart-contents-view'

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
  return (
    <CartContentsView
      lines={lines}
      subtotalPaise={cart.subtotalPaise}
      collectionsHref={collectionsHref}
      reorderSkipped={reorderSkipped}
      discount={discount}
      totalPaise={total}
      shippingLabel={shippingLabel(hint.charged, freeNow)}
      freeShippingPaise={cartSettings.freeShippingBar && hint.charged ? threshold : null}
      orderNote={cartSettings.orderNote === true}
      upi={
        upi.adjustmentPaise < 0
          ? { totalPaise: upi.totalPaise, savePaise: -upi.adjustmentPaise }
          : null
      }
      emi={emi}
      paymentLabels={paymentLabels}
      abroad={abroad}
      priceChangedNote={priceChangedNote(requestHeaders.get(MARKET_HEADERS.locale))}
    />
  )
}
