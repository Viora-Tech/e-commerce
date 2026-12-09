import { emiOffersContent } from '../data/emi-offers'
import type {
  EmiOffersContext,
  EmiPayChoice,
  EmiPlan,
  EmiProviderId,
  EmiProviderOffer,
} from './emi-offers-types'

/*
 * Amounts, totals and checkout links for the EMI widget and its plans sheet (the sheet's tabs,
 * rows and picked plan are in `emi-sheet-view.ts`). Pure, so the rules are tested on their own.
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

/**
 * A plan's interest over its whole tenure, when the bank's own rate is known (card EMI): what
 * Razorpay's widget shows beside the rate. Zero for a no-cost plan.
 */
export function planInterestPaise(plan: EmiPlan): number | null {
  if (plan.ratePct == null) return null
  if (plan.noCost === true) return 0
  return plan.extraPaise ?? 0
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
