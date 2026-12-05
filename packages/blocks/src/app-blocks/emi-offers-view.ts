import type { EmiOffersContext, EmiPlan, EmiProviderId, EmiProviderOffer } from './emi-offers-types'

/*
 * What the EMI card under the price and its plans sheet show, worked out from the offer
 * (`emi-offers-block.tsx`, `emi-plans-list.tsx`). Pure, so the rules are tested on their own:
 * whole rupees, the cheapest plan, when "No extra cost" may be said, and which tabs the sheet has.
 */

/** Paise rounded to the nearest whole rupee (₹224.92 → ₹225). */
export function wholeRupeesPaise(paise: number): number {
  return Math.round(paise / 100) * 100
}

const RUPEES = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 })

/**
 * An EMI amount in whole rupees with Indian grouping ("₹1,23,456"). EMI is only offered in
 * India (the product page hides it abroad), so this is always rupees, whatever the store's own
 * price format.
 */
export function formatRupees(paise: number): string {
  return `₹${RUPEES.format(wholeRupeesPaise(paise) / 100)}`
}

/** The plan the card names: the cheapest provider's lowest monthly plan. */
export function cheapestPlan(
  offer: EmiOffersContext,
): { provider: EmiProviderOffer; plan: EmiPlan } | null {
  const provider = offer.providers.find((p) => p.id === offer.cheapest)
  if (!provider) return null
  let plan: EmiPlan | null = null
  for (const p of provider.plans) {
    if (!plan || p.monthlyPaise < plan.monthlyPaise) plan = p
  }
  return plan ? { provider, plan } : null
}

/**
 * The card's "No extra cost" chip: only when the plan it names is the provider's own terms
 * (never an estimate) and those terms add nothing to the price.
 */
export function showsNoExtraCost(offer: EmiOffersContext): boolean {
  const pick = cheapestPlan(offer)
  return !!pick && !pick.provider.estimate && pick.plan.noCost === true
}

/**
 * What the shopper pays over the plan, in whole rupees. A no-cost plan totals the price itself
 * (Snapmint rounds each part, so adding the shown parts can be a rupee off, which would contradict
 * "No extra cost"); a plan with a known extra is the price plus that extra; otherwise the part
 * today plus every month as shown.
 */
export function planTotalPaise(plan: EmiPlan, pricePaise: number): number {
  if (plan.noCost === true) return wholeRupeesPaise(pricePaise)
  if (plan.extraPaise) return wholeRupeesPaise(pricePaise + plan.extraPaise)
  return (
    wholeRupeesPaise(plan.downPaymentPaise ?? 0) + wholeRupeesPaise(plan.monthlyPaise) * plan.months
  )
}

/** The sheet's tabs: Snapmint takes UPI and debit cards, Razorpay and Cashfree credit cards. */
export type EmiTabId = 'upi' | 'card'

export type EmiTab = { id: EmiTabId; providers: EmiProviderOffer[] }

const TAB_OF: Record<EmiProviderId, EmiTabId> = {
  snapmint: 'upi',
  razorpay: 'card',
  cashfree: 'card',
}

const TAB_ORDER: EmiTabId[] = ['upi', 'card']

/**
 * The tabs with a provider in them, UPI first. The sheet draws the tab bar only when there are
 * two; with one, its plans show straight away.
 */
export function emiTabs(offer: EmiOffersContext): EmiTab[] {
  return TAB_ORDER.map((id) => ({
    id,
    providers: offer.providers.filter((p) => TAB_OF[p.id] === id),
  })).filter((t) => t.providers.length > 0)
}

/** The tab open first: the one holding the plan the card names. */
export function firstTab(offer: EmiOffersContext): EmiTabId {
  return TAB_OF[offer.cheapest]
}

/** A small mark on the card: each provider, and UPI after Snapmint (Snapmint is paid by UPI). */
export type EmiMark = EmiProviderId | 'upi'

/** The card's provider marks, in the store's order: only providers with a plan for the price. */
export function emiMarks(offer: EmiOffersContext): EmiMark[] {
  return offer.providers.flatMap((p): EmiMark[] =>
    p.id === 'snapmint' ? ['snapmint', 'upi'] : [p.id],
  )
}

/**
 * The small line under a product tile's price (`product-card-emi.tsx`): the same amount the
 * product page's card names (the cheapest monthly, whole rupees), and whether it is only worked
 * out from the price (then the tile says "from"). Null when there is no offer for the price.
 */
export function tileEmiLine(
  offer: EmiOffersContext | null | undefined,
): { monthly: string; estimate: boolean } | null {
  if (!offer || offer.providers.length === 0) return null
  const estimate = offer.providers.find((p) => p.id === offer.cheapest)?.estimate ?? true
  return { monthly: formatRupees(offer.monthlyPaise), estimate }
}
