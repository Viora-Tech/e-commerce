/**
 * What each item of an order can ask for on the "Return or claim" page: a refund, an exchange, a
 * warranty claim, or nothing (and why, for its badge). Pure, so the page and its tests share it.
 * The page feeds it the store's own answers (`orderReturnState`, `exchangeState`,
 * `warrantyState`); nothing here decides a rule, it only reads them per line.
 * "What customers can ask for" per product, collection or brand (`lineAftercareRules`, built on
 * core's `aftercareRuleFor`) hides a refund or an exchange the shop does not take for that item.
 */

export type ReturnsKind = 'refund' | 'exchange' | 'warranty'

export type ReturnsBadge =
  | 'can'
  | 'warranty'
  | 'not_returnable'
  | 'window_ended'
  | 'in_request'
  | 'not_delivered'

export type ReturnsItem = {
  lineId: string
  title: string
  variantTitle: string | null
  imageUrl: string | null
  pricePaise: number
  /** Units that can go back for a refund; 0 when none. */
  refund: number
  /** Sizes or colours it can be swapped to; empty when it cannot be exchanged. */
  swaps: { variantId: string; title: string }[]
  /** Under warranty and claimable, with whether the shop asks for its serial number. */
  warranty: { askSerial: boolean } | null
  badge: ReturnsBadge
}

/** Everything the "Return or claim" page shows of one order, and nothing staff-only. */
export type ReturnsOrderView = {
  number: number
  itemCount: number
  deliveredLabel: string | null
  items: ReturnsItem[]
  /** Built-in codes, then the store's own as `custom:<words>`; "Something else" last. */
  reasons: { code: string; label: string }[]
  problems: { code: string; label: string }[]
  /** Reasons that need the unboxing video (`unboxingVideo` on the store's return rules). */
  videoReasons: string[]
  /** What a refund keeps back: flat on COD, a percent on prepaid (`refundFee`). */
  refundFee: { cod: boolean; codPaise: number; prepaidPercent: number }
  /** The order's customer may not claim online (blocked, or past the limit): contact the shop. */
  claimsClosed: boolean
}

/** The store's answers for one line, as the page reads them. */
export type LineFacts = {
  line: {
    id: string
    title: string
    variantTitle: string | null
    imageUrl: string | null
    unitPricePaise: number
  }
  /** `orderReturnState(...).eligibility`: order-wide `why`, per line `returnable` and `why`. */
  returns: { open: boolean; why: string; line: { returnable: number; why: string } | undefined }
  /** The line's entry in `exchangeState(...).lines` when exchanges are open, else undefined. */
  exchange:
    | { variants: { variantId: string; title: string; current: boolean; soldOut: boolean }[] }
    | undefined
  /** The line in `warrantyState(...)` when claims are open, else undefined. */
  warranty: { covered: boolean; claimable: number; askSerial: boolean } | undefined
  /** The shop's rule for this item (`lineAftercareRules`); undefined allows both. */
  rule?: { refund: boolean; exchange: boolean } | undefined
  /** The order already has a live request and the shop takes one per order. */
  onePerOrderUsed?: boolean | undefined
}

const named = (t: string | null) => (t && t !== 'Default' ? t : null)

function badgeFor(f: LineFacts, refund: number, swaps: number, warranty: boolean): ReturnsBadge {
  if (refund > 0 || swaps > 0) return 'can'
  if (warranty) return 'warranty'
  if (f.onePerOrderUsed) return 'in_request'
  if (f.returns.line?.why === 'already_returning' || f.warranty?.claimable === 0) {
    return 'in_request'
  }
  if (f.returns.why === 'not_delivered' || f.returns.line?.why === 'not_shipped') {
    return 'not_delivered'
  }
  if (f.returns.why === 'window_closed') return 'window_ended'
  return 'not_returnable'
}

/** One item's choices and badge. */
export function itemChoices(f: LineFacts): ReturnsItem {
  const open = !f.onePerOrderUsed
  const refund =
    open && f.returns.open && f.rule?.refund !== false ? (f.returns.line?.returnable ?? 0) : 0
  const swaps =
    open && f.rule?.exchange !== false
      ? (f.exchange?.variants ?? [])
          .filter((v) => !v.current && !v.soldOut)
          .map((v) => ({ variantId: v.variantId, title: v.title }))
      : []
  const warranty =
    open && f.warranty?.covered && f.warranty.claimable > 0
      ? { askSerial: f.warranty.askSerial }
      : null
  return {
    lineId: f.line.id,
    title: f.line.title,
    variantTitle: named(f.line.variantTitle),
    imageUrl: f.line.imageUrl,
    pricePaise: f.line.unitPricePaise,
    refund,
    swaps,
    warranty,
    badge: badgeFor(f, refund, swaps.length, warranty !== null),
  }
}

/** Whether an item can be picked at all. */
export const canPick = (i: ReturnsItem): boolean =>
  i.refund > 0 || i.swaps.length > 0 || i.warranty !== null

/**
 * What the picked items can ask for together. A refund takes several items; an exchange and a
 * warranty claim are one item each (the store opens them per item).
 */
export function kindsFor(picked: readonly ReturnsItem[]): ReturnsKind[] {
  if (picked.length === 0) return []
  const kinds: ReturnsKind[] = []
  if (picked.every((i) => i.refund > 0)) kinds.push('refund')
  const [only] = picked
  if (picked.length === 1 && only) {
    if (only.swaps.length > 0) kinds.push('exchange')
    if (only.warranty) kinds.push('warranty')
  }
  return kinds
}

/**
 * What a refund keeps back, shown on the review step: flat on a cash-on-delivery order, a percent
 * of the items on a prepaid one, never more than the items. Mirrors core's `refundFeeFor` (server
 * only), which decides the real amount when staff refund.
 */
export function refundFeePaise(
  fee: { cod: boolean; codPaise: number; prepaidPercent: number },
  goodsPaise: number,
): number {
  if (goodsPaise <= 0) return 0
  const raw = fee.cod ? fee.codPaise : Math.round((goodsPaise * fee.prepaidPercent) / 100)
  return Math.min(Math.max(0, raw), goodsPaise)
}
