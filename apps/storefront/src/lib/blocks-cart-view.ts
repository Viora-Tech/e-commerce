import 'server-only'
import type { BlocksCartView } from '@commerce/blocks'
import { getCart } from '@commerce/core'
import { isAbroad } from '@commerce/core/checkout-address'
import { headers } from 'next/headers'
import { cartContent as content } from '@/data/cart'
import { readCartId } from '@/lib/cart-cookie'
import { cartDiscountView } from '@/lib/discount-view'
import { editorSampleCart } from '@/lib/editor-sample-cart'
import { MARKET_HEADERS, marketPath } from '@/lib/markets'
import { storeCartMethods } from '@/lib/payments'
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
export async function blocksCartView(storeId: string): Promise<BlocksCartView> {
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
    return {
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
  }
  const discount = sample ? null : await cartDiscountView(cart.id, cart.discountCode)
  const discountPaise = discount?.amountPaise ?? 0
  const total = Math.max(0, cart.subtotalPaise - discountPaise)
  const india = await inStore(storeId, (tx) =>
    cartShippingHint(tx, storeId, sample ? null : cart.id),
  )
  const hint = abroad ? { charged: true, freeAbovePaise: null } : india
  const threshold = discount?.freeShipping ? null : hint.freeAbovePaise
  const freeNow = discount?.freeShipping === true || (threshold !== null && total >= threshold)
  const methods = await storeRead(storeId, 'cart-methods', (tx) => storeCartMethods(tx, storeId))
  return {
    ...base,
    ...(sample ? { sample: true as const } : {}),
    lines: lines.map((l) => ({
      id: l.id,
      variantId: l.variantId,
      productHandle: l.productHandle,
      productTitle: l.productTitle,
      variantTitle: l.variantTitle === 'Default' ? '' : l.variantTitle,
      imageUrl: l.imageUrl,
      quantity: l.quantity,
      unitPricePaise: l.unitPricePaise,
      linePaise: l.linePaise,
      available: l.available,
      preorder: l.preorder
        ? { badge: l.preorderBadge ?? content.preorder, note: l.preorderNote ?? null }
        : null,
      priceChanged: Boolean(l.saleEndedFromPaise),
    })),
    itemCount: lines.reduce((n, l) => n + l.quantity, 0),
    subtotalPaise: cart.subtotalPaise,
    discount:
      discount?.label && discountPaise > 0 ? { label: discount.label, paise: discountPaise } : null,
    totalPaise: total,
    shippingLabel: !hint.charged || freeNow ? content.shippingFree : content.shippingAtCheckout,
    freeShippingPaise: hint.charged ? threshold : null,
    paymentLabels: abroad
      ? [...content.paymentsAbroad]
      : methods.flatMap((id) => content.payments[id] ?? []),
  }
}
