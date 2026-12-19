/** SOURCE OF TRUTH: the stopped Pay for an item that ran out — WHAT: the result `checkoutAction` returns for `OutOfStock`, naming the item and how many are left / WHY: the shopper is told what to change instead of landing on the general error page */
import 'server-only'

import type { CartLineView } from '@commerce/core'
import { checkoutSoldOutContent } from '@/data/checkout-sold-out'
import { checkoutSoldOutContentHi } from '@/data/hi/checkout-sold-out'
import type { CheckoutResult } from './checkout-result'

type Line = Pick<CartLineView, 'variantId' | 'productTitle' | 'quantity' | 'available'>

/** `lines`: the cart as it is now. `locale`: the market's; Hindi over English, else English. */
export function soldOutResult(
  variantId: string,
  lines: readonly Line[],
  locale = 'en',
): NonNullable<CheckoutResult> {
  const copy =
    locale === 'hi'
      ? { ...checkoutSoldOutContent, ...checkoutSoldOutContentHi }
      : checkoutSoldOutContent
  const line = lines.find((l) => l.variantId === variantId)
  // An item inside a set is not a line of its own.
  if (!line) return { error: copy.unknown }
  const left = Math.max(0, line.available)
  if (left >= line.quantity) return { error: copy.unknown, soldOut: variantId }
  const error = left < 1 ? copy.gone(line.productTitle) : copy.fewer(line.productTitle, left)
  return { error, soldOut: variantId }
}
