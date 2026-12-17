import 'server-only'

import type { CartLineBreak, CartNudge } from '@commerce/blocks/quantity-breaks'
import { type CartView, type CodeRejection, resolveCartDiscount, tieredParts } from '@commerce/core'
import { cartLineBreaks, cartNudge } from './cart-breaks'
import { currentCustomer } from './customer-session'
import { breaksSettings } from './quantity-breaks'
import { requestStoreId } from './request-store'
import { inStore } from './store-context'

/*
 * The cart/checkout discount summary, read while the page renders. Kept out of the
 * 'use server' actions file (`discount-actions.ts`), where every export is an endpoint the
 * browser can call with any cart id (security audit 2026-09-28 branch, ported 2026-10-06).
 */

/** What the cart or checkout summary shows for the discount in force. */
export type CartDiscountView = {
  label: string
  code: string | null
  amountPaise: number
  freeShipping: boolean
  /** Set when the saved code no longer works, so the UI can say so and drop it. */
  codeRejected: CodeRejection | null
  /** The quantity break each cart line reached, by line id (Quantity breaks app). */
  breaks?: Record<string, CartLineBreak> | undefined
  /** The next quantity break within reach. */
  nudge?: CartNudge | null | undefined
}

/** Server-side read used by the cart and checkout pages to render the summary. */
export async function cartDiscountView(
  cart: Pick<CartView, 'id' | 'discountCode' | 'lines'>,
): Promise<CartDiscountView | null> {
  const storeId = await requestStoreId()
  // A signed-in shopper is known before checkout, so discounts limited to customers or
  // segments show (or drop) for them on the cart already; guests are checked at checkout.
  const me = await currentCustomer(storeId)
  const { outcome, codeRejected, nudges } = await inStore(storeId, (tx) =>
    resolveCartDiscount({ storeId, tx }, cart.id, cart.discountCode, { email: me?.email }),
  )
  const tiers = tieredParts(outcome)
  const show = tiers.length > 0 || nudges?.length ? await breaksSettings(storeId) : null
  const nudge = show?.cartNudge ? cartNudge(cart.lines, nudges ?? []) : null
  if (!outcome) {
    return codeRejected || nudge ? { ...EMPTY, codeRejected, nudge } : null
  }
  const code = outcome.discount.code
  return {
    // A code shows as the code the shopper typed; its title is the merchant's own name for it
    // ("Payment test, delete after…"). An automatic discount has only its title to show, also
    // beside a code it adds up with.
    label: code
      ? [code, ...new Set(tiers.map((t) => t.discount.title))].join(' + ')
      : outcome.label,
    code,
    amountPaise: outcome.amountPaise,
    freeShipping: outcome.freeShipping,
    codeRejected,
    breaks: show?.cartChip ? cartLineBreaks(cart.lines, tiers) : undefined,
    nudge,
  }
}

/** No discount in force: only the refusal or the nudge to show. */
const EMPTY = { label: '', code: null, amountPaise: 0, freeShipping: false }
