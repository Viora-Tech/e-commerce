'use client'

import { useState } from 'react'
import { quantityBreaksContent as copy } from '../../data/quantity-breaks'
import { useFormatPaise } from '../../money-format'
import type { BreakAddon, BreakExtras, BreakExtrasPick, BreakGift } from './break-types'

/** One tier's gift as its card shows it. */
export type GiftView = {
  title: string
  /** "Free glass skates set" or "Unlocks at 3 · worth Rs. 499". */
  line: string
  worth: string
  tag: string | null
  /** Its tier is the picked one: the gift goes in with it. */
  given: boolean
  /** None of its colours is in stock: "Gift out of stock", the tier still works. */
  out: boolean
  variants: BreakGift['variants']
  picked: string | null
}

export type AddonView = BreakAddon & { price: string; was: string | null; ticked: boolean }

/**
 * The gift and add-on part of the tier cards (Quantity breaks phase 2): which tier shows which
 * gift, the gift's colour, the add-on tick boxes (never ticked when the page opens) and what the
 * buy button sends. The server prices every one of them again; nothing here is a price it trusts.
 */
export function useBreakExtras(extras: BreakExtras | null | undefined, shown: number | null) {
  const money = useFormatPaise()
  const [giftPicks, setGiftPicks] = useState<Record<number, string>>({})
  const [ticked, setTicked] = useState<string[]>([])

  const gifts = extras?.gifts ?? []
  const giftOf = (quantity: number) => gifts.find((g) => g.quantity === quantity) ?? null
  const viewOf = (quantity: number): GiftView | null => {
    const g = giftOf(quantity)
    // Off the picked tier, a gift shows only when the merchant shows locked gifts.
    if (!g || (quantity !== shown && !extras?.showLocked)) return null
    const title = copy.gift.count(g.count, g.title)
    const worth = money(g.worthPaise)
    const picked = giftPicks[g.quantity] ?? g.variants[0]?.id ?? null
    return {
      title,
      line: extras?.giftLine || copy.gift.unlocks(g.quantity, copy.gift.worth(worth)),
      worth,
      tag: extras?.giftTag || null,
      given: g.quantity === shown,
      out: g.variants.length === 0,
      variants: g.variants,
      picked,
    }
  }
  // The next gift above the picked tier, for "Add 1 more and get ... free" in the picked card.
  const nextGift =
    extras?.showLocked && shown !== null
      ? (gifts
          .filter((g) => g.quantity > shown && g.variants.length > 0)
          .sort((a, b) => a.quantity - b.quantity)[0] ?? null)
      : null
  const nextLine =
    nextGift && shown !== null && !giftOf(shown)
      ? copy.gift.nextTier(nextGift.quantity - shown, nextGift.title)
      : null

  const open =
    (extras?.addons.length ?? 0) > 0 && shown !== null && shown >= (extras?.addonFrom ?? 1)
  const addons: AddonView[] = open
    ? (extras?.addons ?? []).map((a) => ({
        ...a,
        price: money(a.dealPricePaise),
        was: a.dealPricePaise < a.pricePaise ? money(a.pricePaise) : null,
        ticked: ticked.includes(a.variantId),
      }))
    : []
  const chosen = addons.filter((a) => a.ticked)
  const shownGift = shown !== null ? giftOf(shown) : null
  const giftVariantId = shownGift
    ? (giftPicks[shownGift.quantity] ?? shownGift.variants[0]?.id ?? null)
    : null
  const pick: BreakExtrasPick | null = extras
    ? { giftVariantId, addonVariantIds: chosen.map((a) => a.variantId) }
    : null

  const toggleAddon = (variantId: string) =>
    setTicked((t) => (t.includes(variantId) ? t.filter((x) => x !== variantId) : [...t, variantId]))
  const pickGift = (quantity: number, variantId: string) =>
    setGiftPicks((p) => ({ ...p, [quantity]: variantId }))

  return {
    giftView: viewOf,
    nextLine,
    addons,
    addonPaise: chosen.reduce((n, a) => n + a.dealPricePaise, 0),
    addonCount: chosen.length,
    pick,
    toggleAddon,
    pickGift,
  }
}
