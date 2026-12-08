import { emiOffersContent } from '../data/emi-offers'
import type {
  EmiBankOffer,
  EmiOffersContext,
  EmiPayChoice,
  EmiPlan,
  EmiProviderId,
  EmiProviderOffer,
} from './emi-offers-types'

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

/**
 * The sheet's tabs, as Razorpay's Affordability Widget splits them: "Card EMI" (Razorpay, and
 * Cashfree's card EMI) and "Cardless EMI / Pay later" (Snapmint, paid by UPI).
 */
export type EmiTabId = 'card' | 'cardless'

export type EmiTab = { id: EmiTabId; providers: EmiProviderOffer[] }

const TAB_OF: Record<EmiProviderId, EmiTabId> = {
  razorpay: 'card',
  cashfree: 'card',
  snapmint: 'cardless',
}

const TAB_ORDER: EmiTabId[] = ['card', 'cardless']

/**
 * The tabs with a provider in them, Card EMI first (Razorpay's order). The sheet draws the tab
 * bar only when there are two; with one, its plans show straight away.
 */
export function emiTabs(offer: EmiOffersContext): EmiTab[] {
  return TAB_ORDER.map((id) => ({
    id,
    providers: offer.providers.filter((p) => TAB_OF[p.id] === id),
  })).filter((t) => t.providers.length > 0)
}

/** The tab open first: the one holding the plan the line names. */
export function firstTab(offer: EmiOffersContext): EmiTabId {
  return TAB_OF[offer.cheapest]
}

/** Every value a plan's "Choose" button may put on the checkout URL (`?pay=`). */
export const EMI_PAY_CHOICES = ['snapmint', 'razorpay_emi', 'cashfree_emi'] as const

const PAY_CHOICE_OF: Record<EmiProviderId, EmiPayChoice> = {
  snapmint: 'snapmint',
  razorpay: 'razorpay_emi',
  cashfree: 'cashfree_emi',
}

/** What checkout preselects for a provider's plan. */
export function emiPayChoice(provider: EmiProviderId): EmiPayChoice {
  return PAY_CHOICE_OF[provider]
}

/**
 * Where a plan's "Choose" button sends the shopper once the item is in the cart: the store's
 * checkout entry (it hands off to a branded checkout origin when there is one) with the way to
 * pay checkout should preselect.
 */
export function emiCheckoutHref(choice: EmiPayChoice): string {
  return `/checkout/start?pay=${choice}`
}

/** A Razorpay bank code as shoppers know the bank (`HDFC_DC` → "HDFC Bank"); else the code. */
export function bankName(code: string): string {
  return emiOffersContent.banks[code.replace(/_DC$/i, '').toUpperCase()] ?? code
}

/** A provider's banks, credit card EMI and debit card EMI apart, each in Razorpay's order. */
export function bankGroups(provider: EmiProviderOffer): {
  credit: EmiBankOffer[]
  debit: EmiBankOffer[]
} {
  const banks = provider.banks ?? []
  return { credit: banks.filter((b) => !b.debit), debit: banks.filter((b) => b.debit) }
}

/**
 * A plan's interest over its whole tenure, when the bank's own rate is known (card EMI): what
 * Razorpay's widget shows beside the rate. Zero for a no-cost plan.
 */
export function planInterestPaise(plan: EmiPlan): number | null {
  if (plan.ratePct == null) return null
  if (plan.noCost === true) return 0
  return plan.extraPaise ?? 0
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
