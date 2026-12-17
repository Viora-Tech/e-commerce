/** SOURCE OF TRUTH: what a tier card shows — WHAT: the variant picked for each item of a tier, its price (by `@commerce/money`'s `tierAmount`, the sum checkout uses), the stock each tier needs, and the cart lines the pick makes / WHY: pure, so the card, the buy button and the tests agree; it never works out a price of its own */
import { type TierLine, tierAmount } from '@commerce/money'
import type { BreakProduct, BreakTier, BreakVariant } from './break-types'

export type BreakLine = { variantId: string; quantity: number }

export type TierPrice = {
  grossPaise: number
  savedPaise: number
  totalPaise: number
  /** What one item comes to; null when the items have different prices. */
  eachPaise: number | null
  /** Percent saved: the tier's own (12.5 stays 12.5), else to the nearest whole. */
  percent: number
}

/** The variants of a tier's items as cart lines, the same variant together. */
export function breakLines(picks: readonly BreakVariant[]): BreakLine[] {
  const counts = new Map<string, number>()
  for (const v of picks) counts.set(v.id, (counts.get(v.id) ?? 0) + 1)
  return [...counts].map(([variantId, quantity]) => ({ variantId, quantity }))
}

export function tierPrice(
  productId: string,
  tier: BreakTier,
  picks: readonly BreakVariant[],
): TierPrice {
  const lines: TierLine[] = picks.map((v) => ({
    productId,
    quantity: 1,
    unitPricePaise: v.pricePaise,
  }))
  const grossPaise = lines.reduce((n, l) => n + l.unitPricePaise, 0)
  const savedPaise = Math.min(grossPaise, tierAmount(lines, tier))
  const totalPaise = grossPaise - savedPaise
  const samePrice = picks.every((v) => v.pricePaise === picks[0]?.pricePaise)
  return {
    grossPaise,
    savedPaise,
    totalPaise,
    eachPaise: samePrice ? Math.round(totalPaise / Math.max(1, picks.length)) : null,
    percent:
      tier.method === 'percent'
        ? tier.value / 100
        : Math.round((savedPaise / Math.max(1, grossPaise)) * 100),
  }
}

/** How many of the product can still be bought; null without a limit. */
export function stockLeft(product: BreakProduct, anyVariant: boolean, picked: BreakVariant) {
  const from = anyVariant ? product.variants.filter((v) => v.purchasable) : [picked]
  return from.some((v) => v.cap === null) ? null : from.reduce((n, v) => n + (v.cap ?? 0), 0)
}

/** The first variant asked for more times than there are; null when every pick is in stock. */
export function overStock(picks: readonly BreakVariant[]): BreakVariant | null {
  return (
    picks.find((v) => v.cap !== null && picks.filter((p) => p.id === v.id).length > v.cap) ?? null
  )
}

/**
 * The variant after one option changes on an item: the exact combination when it can be bought,
 * else the one that can which keeps the most of the item's other options.
 */
export function withOption(
  product: BreakProduct,
  from: BreakVariant,
  optionId: string,
  valueId: string,
): BreakVariant | null {
  const own = new Set(product.options.find((o) => o.id === optionId)?.values.map((v) => v.id) ?? [])
  const keep = from.optionValueIds.filter((id) => !own.has(id))
  const score = (v: BreakVariant) => keep.filter((id) => v.optionValueIds.includes(id)).length
  const [best] = product.variants
    .filter((v) => v.purchasable && v.optionValueIds.includes(valueId))
    .sort((a, b) => score(b) - score(a))
  return best ?? null
}

/**
 * The variants of `count` items: the shopper's own choice for an item, else the variant picked on
 * the page, moving on to others in stock once that one runs out.
 */
export function itemPicks(
  product: BreakProduct,
  count: number,
  page: BreakVariant,
  chosen: Readonly<Record<number, string>>,
): BreakVariant[] {
  const picks: BreakVariant[] = []
  const taken = (id: string) => picks.filter((p) => p.id === id).length
  const reserved = Object.entries(chosen).filter(([i]) => Number(i) < count)
  const free = (v: BreakVariant) =>
    v.purchasable &&
    (v.cap === null ||
      taken(v.id) + reserved.filter(([i, id]) => Number(i) >= picks.length && id === v.id).length <
        v.cap)
  for (let i = 0; i < count; i++) {
    const own = product.variants.find((v) => v.id === chosen[i])
    picks.push(own ?? (free(page) ? page : (product.variants.find(free) ?? page)))
  }
  return picks
}

/**
 * The small line under a tier's name: what each item costs, then the merchant's words with the
 * saving in them, or the saving. A tier that saves nothing shows only the merchant's words.
 */
export function tierLine(
  label: string,
  each: string | null,
  saved: string | null,
  youSave: (saved: string) => string,
): string | null {
  const words = label ? label.replaceAll('{saved}', saved ?? '').trim() : saved && youSave(saved)
  if (!saved) return words || each
  if (!words) return each
  return each
    ? `${each} · ${words.charAt(0).toLowerCase()}${words.slice(1)}`
    : `${words.charAt(0).toUpperCase()}${words.slice(1)}`
}
