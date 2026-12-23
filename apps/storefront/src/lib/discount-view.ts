import 'server-only'

import type { CartLineBreak, CartNudge } from '@commerce/blocks/quantity-breaks'
import {
  type CartView,
  type CodeRejection,
  cartGiftNeeds,
  type DiscountShopper,
  resolveCartDiscount,
  tieredParts,
} from '@commerce/core'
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

/**
 * Server-side read used by the cart and checkout pages to render the summary. `contact`: checkout's,
 * once typed, so an offer this shopper cannot have (first order only) is off the total before Pay.
 */
export async function cartDiscountView(
  cart: Pick<CartView, 'id' | 'discountCode' | 'lines'>,
  contact: { email: string | null; phone: string | null } | null = null,
): Promise<CartDiscountView | null> {
  const storeId = await requestStoreId()
  // A signed-in shopper is known before checkout, so discounts limited to customers or
  // segments show (or drop) for them on the cart already; guests are checked at checkout.
  const me = await currentCustomer(storeId)
  const { outcome, codeRejected, nudges, giftNeeds } = await inStore(storeId, async (tx) => {
    const giftNeeds = await cartGiftNeeds({ storeId, tx }, cart.id)
    const resolve = (shopper: DiscountShopper) =>
      resolveCartDiscount({ storeId, tx }, cart.id, cart.discountCode, shopper)
    const known = contact
      ? await resolve({ email: me?.email ?? contact.email, phone: contact.phone })
      : null
    // A code refused only for this contact stays in the summary: Pay names it and says why.
    const found = known && !known.codeRejected ? known : await resolve({ email: me?.email })
    return { ...found, giftNeeds }
  })
  const tiers = tieredParts(outcome)
  const show = tiers.length > 0 || nudges?.length ? await breaksSettings(storeId) : null
  const tierNudge = show?.cartNudge ? cartNudge(cart.lines, nudges ?? []) : null
  // A free gift that left the cart below its tier: "Add N more to get your free gift".
  const giftNeeded = giftNeeds.length > 0 ? Math.min(...giftNeeds) : null
  const nudge =
    giftNeeded === null
      ? tierNudge
      : {
          ...(tierNudge ?? { needed: 0, product: null, percent: null, amountPaise: 0 }),
          giftNeeded,
        }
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
