'use client'

import { useEffect, useEffectEvent, useSyncExternalStore } from 'react'
import type { AddToCart, BuyNow } from './store-actions'

/**
 * SOURCE OF TRUTH KEYWORDS: quantity break selection, tier cards, Add 2 to cart
 * WHAT:  The tier a shopper has picked on a product's Quantity breaks cards: how many items, what
 *        they come to, and how to put exactly those in the cart (each with its own size or colour).
 * WHY:   The cards, the buy buttons and the sticky bar are separate trees on the page. The buttons
 *        read the pick here, so there is one Add to cart and it says and adds what the cards show.
 * WHERE: Set by `components/quantity-breaks/quantity-break-cards.tsx`; read by the product page's
 *        buy buttons, the Blocks theme's, the sticky bar and the imported themes' form.
 */
export type BreakSelection = {
  count: number
  totalPaise: number
  /** The total as this page shows prices. */
  total: string
  /** "Pack of 2 · Save 10%". */
  summary: string
  hideStepper: boolean
  /** Why it cannot be bought as picked ("Only 1 left in Black"); null when it can. */
  problem: string | null
  add: () => ReturnType<AddToCart>
  buyNow: ((pay?: string | null) => ReturnType<BuyNow>) | null
}

const picked = new Map<string, BreakSelection>()
const listeners = new Set<() => void>()

/** The variant an imported theme's own picker is on; our product page announces its picks itself. */
const pageVariants = new Map<string, string>()

export function setPageVariant(productId: string, variantId: string) {
  if (pageVariants.get(productId) === variantId) return
  pageVariants.set(productId, variantId)
  for (const listener of listeners) listener()
}

export function usePageVariant(productId: string): string | undefined {
  return useSyncExternalStore(
    onBreakSelection,
    () => pageVariants.get(productId),
    () => undefined,
  )
}

/** Puts (or, with null, clears) the pick for a product and tells whoever reads it. */
export function setBreakSelection(productId: string, selection: BreakSelection | null) {
  if (selection) picked.set(productId, selection)
  else if (!picked.delete(productId)) return
  for (const listener of listeners) listener()
}

export const breakSelectionOf = (productId: string): BreakSelection | null =>
  picked.get(productId) ?? null

function onBreakSelection(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The pick for a product, or null where it has no live deal (and while the page loads). */
export function useBreakSelection(productId: string | undefined): BreakSelection | null {
  return useSyncExternalStore(
    onBreakSelection,
    () => (productId ? breakSelectionOf(productId) : null),
    () => null,
  )
}

/**
 * The pick an add of `quantity` is for. With the theme's quantity box kept on the page, a number
 * of the shopper's own (5, say) is a plain add of that many, which the cart still prices by tier.
 */
function breakFor(productId: string, quantity: number): BreakSelection | null {
  const deal = breakSelectionOf(productId)
  return deal && (deal.hideStepper || deal.count === quantity) ? deal : null
}

/** Add to cart that adds the picked tier's items when the product has a deal. */
export const addWithBreak =
  (productId: string, add: AddToCart): AddToCart =>
  (variantId, quantity) =>
    breakFor(productId, quantity)?.add() ?? add(variantId, quantity)

/** Buy it now for the picked tier's items when the product has a deal. */
export const buyNowWithBreak =
  (productId: string, buyNow: BuyNow): BuyNow =>
  (variantId, quantity, pay) =>
    breakFor(productId, quantity)?.buyNow?.(pay) ?? buyNow(variantId, quantity, pay)

/**
 * The pick as the buy buttons show it (null: a plain add). A quantity box kept on the page
 * follows the picked tier.
 */
export function useBreakPick(
  productId: string | undefined,
  quantity: number,
  setQuantity: (quantity: number) => void,
): BreakSelection | null {
  const deal = useBreakSelection(productId)
  const follow = deal && !deal.hideStepper ? deal.count : null
  const set = useEffectEvent(setQuantity)
  useEffect(() => {
    if (follow !== null) set(follow)
  }, [follow])
  return deal && (deal.hideStepper || deal.count === quantity) ? deal : null
}
