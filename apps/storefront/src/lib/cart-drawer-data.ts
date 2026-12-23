import 'server-only'
import { getCart } from '@commerce/core'
import { readCartId } from './cart-cookie'
import { cartDiscountView } from './discount-view'
import { editorSampleCart } from './editor-sample-cart'
import { lineThumb } from './line-thumb'
import { cartShippingHint } from './shipping'
import { inStore } from './store-context'

/** What the theme's own cart drawer draws: lines, subtotal, free shipping and a quantity break. */
export async function cartDrawerData(storeId: string) {
  const cartId = await readCartId()
  const sample = await editorSampleCart(storeId)
  const cart = cartId ? await inStore(storeId, (tx) => getCart({ storeId, tx }, cartId)) : null
  const own = cart?.status === 'open' ? cart : null
  const open = sample ?? own
  const discount = own && !sample ? await cartDiscountView(own) : null
  const breaks = discount?.breaks ?? {}
  const hint = await inStore(storeId, (tx) => cartShippingHint(tx, storeId, own?.id ?? null))
  return {
    lines: (open?.lines ?? []).map((l) => ({
      id: l.id,
      // The variant and one unit's price: a market catalog's fixed price prices the line.
      variantId: l.variantId,
      unitPricePaise: l.unitPricePaise,
      handle: l.productHandle,
      title: l.productTitle,
      variantTitle: l.variantTitle === 'Default' ? null : l.variantTitle,
      quantity: l.quantity,
      linePaise: l.linePaise,
      imageUrl: lineThumb(l),
      // A deal's gift or add-on keeps the quantity the deal gives (the server holds it there).
      available: l.dealExtra ? l.quantity : l.available,
      tier: breaks[l.id] ?? null,
      dealExtra: l.dealExtra ?? null,
      listPricePaise: l.listPricePaise,
    })),
    itemCount: open?.itemCount ?? 0,
    subtotalPaise: open?.subtotalPaise ?? 0,
    freeAbovePaise: hint.freeAbovePaise,
    // Quantity breaks app: its discount shows here once a tier applies; any other discount waits
    // for the cart page, as before.
    deal:
      discount && Object.keys(breaks).length > 0
        ? { label: discount.label, paise: discount.amountPaise }
        : null,
    nudge: discount?.nudge ?? null,
  }
}
