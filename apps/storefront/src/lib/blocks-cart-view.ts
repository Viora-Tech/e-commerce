import 'server-only'
import type { BlocksCartView } from '@commerce/blocks'
import { getCart } from '@commerce/core'
import { applyPaymentAdjustment } from '@commerce/core/adjustment-math'
import { isAbroad } from '@commerce/core/checkout-address'
import { emiOfferFor } from '@commerce/plugin-emi/offer-for'
import { headers } from 'next/headers'
import { cartContent as content } from '@/data/cart'
import { readCartId } from '@/lib/cart-cookie'
import { type CartDiscountView, cartDiscountView } from '@/lib/discount-view'
import { editorSampleCart } from '@/lib/editor-sample-cart'
import { storeKeptEmi } from '@/lib/emi-offers'
import { emiConfigWhere } from '@/lib/emi-tiles'
import { lineThumb } from '@/lib/line-thumb'
import { MARKET_HEADERS, marketPath } from '@/lib/markets'
import { storeCartMethods, storeUpiDiscount } from '@/lib/payments'
import { priceChangedNote } from '@/lib/price-changed'
import { cartShippingHint } from '@/lib/shipping'
import { storeRead } from '@/lib/store-cache'
import { inStore } from '@/lib/store-context'

/**
 * The shopper's cart as plain data for the Blocks theme's cart page blocks
 * (`SectionMetadata.cartView`): the same cart, discount, free-shipping and payment-method
 * loaders and rules as the older cart page (`cart-contents.tsx`), nothing of its own. In the theme editor's canvas an empty
 * cart holds sample lines (`editor-sample-cart.ts`).
 */
export async function blocksCartView(
  storeId: string,
  skipped?: BlocksCartView['skipped'],
): Promise<{ view: BlocksCartView; discount: CartDiscountView | null }> {
  const cartId = await readCartId()
  const sample = await editorSampleCart(storeId)
  const own = cartId ? await inStore(storeId, (tx) => getCart({ storeId, tx }, cartId)) : null
  const cart = sample ?? own
  const lines = cart?.status === 'open' ? cart.lines : []
  const requestHeaders = await headers()
  const shopHref = marketPath(requestHeaders.get(MARKET_HEADERS.prefix) ?? '', '/collections')
  const abroad = isAbroad(requestHeaders.get(MARKET_HEADERS.country) ?? 'IN')
  const base = {
    shopHref,
    taxNote: abroad ? content.taxesAtCheckoutAbroad : content.taxesAtCheckout,
    priceChangedNote: priceChangedNote(requestHeaders.get(MARKET_HEADERS.locale)),
  }
  if (!cart || lines.length === 0) {
    const view: BlocksCartView = {
      ...base,
      lines: [],
      itemCount: 0,
      subtotalPaise: 0,
      discount: null,
      totalPaise: 0,
      shippingLabel: content.shippingAtCheckout,
      freeShippingPaise: null,
      paymentLabels: [],
    }
    return { view, discount: null }
  }
  const discount = sample ? null : await cartDiscountView(cart)
  const discountPaise = discount?.amountPaise ?? 0
  const total = Math.max(0, cart.subtotalPaise - discountPaise)
  const india = await inStore(storeId, (tx) =>
    cartShippingHint(tx, storeId, sample ? null : cart.id),
  )
  const hint = abroad ? { charged: true, freeAbovePaise: null } : india
  const threshold = discount?.freeShipping ? null : hint.freeAbovePaise
  const freeNow = discount?.freeShipping === true || (threshold !== null && total >= threshold)
  const methods = await storeRead(storeId, 'cart-methods', (tx) => storeCartMethods(tx, storeId))
  // As the older cart page: the price checkout charges by UPI, and EMI where the app offers it on
  // the cart. Neither for a shopper abroad.
  const upiDiscount = abroad
    ? null
    : await storeRead(storeId, 'upi-discount', (tx) => storeUpiDiscount(tx, storeId))
  const upi = applyPaymentAdjustment(total, upiDiscount)
  const emi = abroad
    ? null
    : emiOfferFor(emiConfigWhere(await storeKeptEmi(storeId), 'cart'), total)
  const view: BlocksCartView = {
    ...base,
    ...(sample ? { sample: true as const } : {}),
    lines: lines.map((l) => ({
      id: l.id,
      variantId: l.variantId,
      productHandle: l.productHandle,
      productTitle: l.productTitle,
      variantTitle: l.variantTitle === 'Default' ? '' : l.variantTitle,
      imageUrl: lineThumb(l),
      quantity: l.quantity,
      unitPricePaise: l.unitPricePaise,
      linePaise: l.linePaise,
      available: l.dealExtra ? l.quantity : l.available,
      dealExtra: l.dealExtra ?? null,
      listPricePaise: l.listPricePaise,
      preorder: l.preorder
        ? { badge: l.preorderBadge ?? content.preorder, note: l.preorderNote ?? null }
        : null,
      priceChanged: Boolean(l.saleEndedFromPaise),
      tier: discount?.breaks?.[l.id] ?? null,
    })),
    itemCount: lines.reduce((n, l) => n + l.quantity, 0),
    subtotalPaise: cart.subtotalPaise,
    discount:
      discount?.label && discountPaise > 0 ? { label: discount.label, paise: discountPaise } : null,
    nudge: discount?.nudge ?? null,
    totalPaise: total,
    shippingLabel: !hint.charged || freeNow ? content.shippingFree : content.shippingAtCheckout,
    freeShippingPaise: hint.charged ? threshold : null,
    paymentLabels: abroad
      ? [...content.paymentsAbroad]
      : methods.flatMap((id) => content.payments[id] ?? []),
    upi:
      upi.adjustmentPaise < 0
        ? { totalPaise: upi.totalPaise, savePaise: -upi.adjustmentPaise }
        : null,
    emi,
    skipped,
  }
  return { view, discount }
}
