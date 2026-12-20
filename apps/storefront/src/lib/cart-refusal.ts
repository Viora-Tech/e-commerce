/** SOURCE OF TRUTH: why an add to cart was refused, in the shopper's words — WHAT: the message for each error `addToCart` throws for the shopper (sold out, pre-orders full, the cart limit, not on sale, hidden, not sold here, pre-orders kept apart), null for anything else, in the page's language / WHY: Add to cart, Buy it now and quantity breaks say the same thing, shown by the button pressed */
import 'server-only'

import {
  CartLimitExceeded,
  NotLaunchedYet,
  NotSoldInMarket,
  OutOfStock,
  PreorderLimitReached,
  PreorderMixedCart,
  PriceNotSet,
  VariantHidden,
} from '@commerce/core'
import { headers } from 'next/headers'
import { cartContent } from '@/data/cart'
import { type CartRefusedWords, cartContentHi } from '@/data/hi/cart'
import { MARKET_HEADERS } from './markets'

/** The refusal words in this request's language. */
export async function requestCartWords(): Promise<CartRefusedWords> {
  const hindi = (await headers()).get(MARKET_HEADERS.locale) === 'hi'
  return hindi ? cartContentHi.refused : cartContent.refused
}

/** The reason to show, or null when the error is not the shopper's to see. */
export function cartRefusal(err: unknown, words: CartRefusedWords): string | null {
  // A campaign that keeps its pre-orders apart, in its own words when it has some (#143).
  if (err instanceof PreorderMixedCart) return err.shopperMessage ?? cartContent.preorderMixedCart
  // Before OutOfStock, which it is a kind of.
  if (err instanceof PreorderLimitReached) return words.preorderFull
  if (err instanceof OutOfStock) return words.soldOut
  if (err instanceof CartLimitExceeded) return words.cartLimit(err.title, err.max)
  if (err instanceof NotLaunchedYet || err instanceof PriceNotSet) return words.notOnSale
  if (err instanceof VariantHidden) return words.hidden
  if (err instanceof NotSoldInMarket) return words.notSoldInMarket
  return null
}
