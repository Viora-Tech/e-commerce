/** SOURCE OF TRUTH: Quantity breaks gifts and add-ons, the rules — WHAT: the tier a cart reached on a deal (`reachedTier`), an add-on's deal price (`addonUnitPrice`), and what each gift or add-on line in a cart must be now (`planDealExtras`: keep at the server's price, drop, or bring a gift back) / WHY: owner answers 23 Dec 2026; one pure function so the cart, checkout and placeOrder all decide the same way, and the client never prices a line. Add-ons never count toward a tier; a gift only while its tier is met and its stock covers it */
import type { CartDealGift, DealExtraMark } from '@commerce/db'
import {
  type QuantityTier,
  roundToWholeUnit,
  type TierCountMode,
  tierGroupsOf,
} from '@commerce/money'
import { type DiscountCartLine, linesIn } from '../discounts/evaluate'
import type { DealAddon, DealGift } from './schemas'

/** A deal as its extras read it, already in the visitor's A/B version. */
export type ExtrasDeal = {
  id: string
  /** Running now (switched on, inside its dates, not "no deal" for this visitor). */
  live: boolean
  appliesTo: 'products' | 'collections' | 'all'
  appliesToIds: string[]
  tiers: QuantityTier[]
  mode: TierCountMode
  gift: DealGift | null
  addon: DealAddon | null
  /**
   * A discount code took the deal's place (codes that do not add up with it): the deal's price is
   * off this cart, so its gift is too and add-ons sell at their normal price.
   */
  displaced?: boolean | undefined
  /** The deal's own automatic discount. */
  discountId?: string | undefined
}

/** A cart line as the plan reads it. */
export type ExtrasLine = DiscountCartLine & {
  id: string
  variantId: string
  extra: DealExtraMark | null
  /** The variant's list price now. */
  listPricePaise: number
  /** Units that can be sold from stock now (never a pre-order); null: not tracked. */
  freeStock: number | null
}

/** A gift product's variants that could be given. */
export type GiftVariant = { id: string; productId: string; freeStock: number | null }

export type ExtraAction =
  | { kind: 'keep'; lineId: string; unitPricePaise: number; quantity: number }
  | { kind: 'drop'; lineId: string }
  | { kind: 'add'; dealId: string; variantId: string; quantity: number }

/** The biggest tier the cart's own items reached on the deal; 0 below the first. */
export function reachedTier(
  lines: readonly DiscountCartLine[],
  deal: Pick<ExtrasDeal, 'appliesTo' | 'appliesToIds' | 'tiers' | 'mode'>,
): number {
  const own = linesIn([...lines], deal.appliesTo, deal.appliesToIds)
  const groups = tierGroupsOf(own, deal.tiers, deal.mode)
  const most = Math.max(0, ...groups.map((g) => g.items))
  return Math.max(0, ...deal.tiers.filter((t) => t.quantity <= most).map((t) => t.quantity))
}

/** The gift the reached tier gives; null when it gives none. */
export function tierGift(gift: DealGift | null, reached: number) {
  if (!gift?.enabled || reached < 1) return null
  return gift.tiers.find((g) => g.quantity === reached) ?? null
}

/** The next tier up with a gift: how many more items it takes. Null when none is left. */
export function nextGift(gift: DealGift | null, reached: number, items: number) {
  if (!gift?.enabled) return null
  const up = gift.tiers.filter((g) => g.quantity > reached).sort((a, b) => a.quantity - b.quantity)
  const g = up[0]
  return g ? { ...g, needed: Math.max(1, g.quantity - items) } : null
}

/** One unit of an add-on at its deal price: never below zero, never above its list price. */
export function addonUnitPrice(
  item: Pick<DealAddon['items'][number], 'method' | 'value'>,
  listPricePaise: number,
): number {
  if (item.method === 'price') return Math.max(0, Math.min(item.value, listPricePaise))
  const off =
    item.method === 'percent'
      ? roundToWholeUnit((listPricePaise * item.value) / 10_000)
      : item.value
  return Math.max(0, listPricePaise - Math.min(off, listPricePaise))
}

/** Whether the add-on offer is open at this tier. */
export const addonOpen = (addon: DealAddon | null, reached: number): boolean =>
  Boolean(addon?.enabled) && reached >= Math.max(1, addon?.fromQuantity ?? 1)

const inStock = (free: number | null, wanted: number) => free === null || free >= wanted

/**
 * What every gift and add-on line must be now, and the gifts to bring back. Idempotent: run on a
 * cart it already fixed, it keeps every line as it is. Rules:
 * - the tier counts only the cart's own items (gift and add-on lines never count);
 * - a gift stays at ₹0 while its deal runs, its tier is met, it is that tier's product and its
 *   stock covers it; one gift line per deal, its quantity the tier's;
 * - a gift that left comes back when the tier is met again, in the colour the shopper picked,
 *   unless they removed it; out of stock it stays away (the deal's price still works);
 * - an add-on stays at its deal price while its deal runs and its tier is met, one unit, at most
 *   one line per add-on product; otherwise it leaves;
 * - while a code has taken the deal's place, no gift (it comes back if the code goes) and add-ons
 *   at their normal price.
 */
export function planDealExtras(input: {
  lines: readonly ExtrasLine[]
  deals: ReadonlyMap<string, ExtrasDeal>
  picks: readonly CartDealGift[]
  giftVariants: readonly GiftVariant[]
}): ExtraAction[] {
  const own = input.lines.filter((l) => !l.extra)
  const actions: ExtraAction[] = []
  const reached = new Map<string, number>()
  const tierOf = (deal: ExtrasDeal) => {
    if (!deal.live) return 0
    const hit = reached.get(deal.id) ?? reachedTier(own, deal)
    reached.set(deal.id, hit)
    return hit
  }
  const giftLineOf = new Set<string>()
  const addonSeen = new Set<string>()
  for (const l of input.lines) {
    if (!l.extra) continue
    const deal = input.deals.get(l.extra.dealId)
    const drop = () => actions.push({ kind: 'drop', lineId: l.id })
    if (!deal) {
      drop()
      continue
    }
    const tier = tierOf(deal)
    if (l.extra.kind === 'gift') {
      const g = deal.displaced ? null : tierGift(deal.gift, tier)
      if (!g || g.productId !== l.productId || giftLineOf.has(deal.id)) {
        drop()
        continue
      }
      if (!inStock(l.freeStock, g.count)) {
        drop()
        continue
      }
      giftLineOf.add(deal.id)
      actions.push({ kind: 'keep', lineId: l.id, unitPricePaise: 0, quantity: g.count })
      continue
    }
    const item = deal.addon?.items.find((a) => a.productId === l.productId)
    const key = `${deal.id}|${l.productId}`
    if (!item || !addonOpen(deal.addon, tier) || addonSeen.has(key) || !inStock(l.freeStock, 1)) {
      drop()
      continue
    }
    addonSeen.add(key)
    const unitPricePaise = deal.displaced
      ? l.listPricePaise
      : addonUnitPrice(item, l.listPricePaise)
    actions.push({ kind: 'keep', lineId: l.id, unitPricePaise, quantity: 1 })
  }
  // Gifts that left (the tier dropped) come back once it is met again, as picked.
  for (const pick of input.picks) {
    const deal = input.deals.get(pick.dealId)
    if (!deal || deal.displaced || pick.removed || giftLineOf.has(pick.dealId)) continue
    const g = tierGift(deal.gift, tierOf(deal))
    if (!g) continue
    const options = input.giftVariants.filter(
      (v) => v.productId === g.productId && inStock(v.freeStock, g.count),
    )
    // The colour the shopper picked, never another one in its place; no pick: the first in stock.
    const v = pick.variantId ? options.find((o) => o.id === pick.variantId) : options[0]
    if (!v) continue
    giftLineOf.add(pick.dealId)
    actions.push({ kind: 'add', dealId: pick.dealId, variantId: v.id, quantity: g.count })
  }
  return actions
}
