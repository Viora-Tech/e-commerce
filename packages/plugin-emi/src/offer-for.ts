import type { EmiOffersContext, EmiPlan, EmiProviderOffer } from '@commerce/blocks'
import { EMI_TENURES_MONTHS, monthlyEmiPaise } from '@commerce/core/emi'
import { bestPlanPerTenure, type RazorpayEmiBankTerms, razorpayBanksFor } from './razorpay-plans'
import { type SnapmintPlanTerms, snapmintPlansFor } from './snapmint-plans'

export type { RazorpayEmiBankTerms } from './razorpay-plans'
export type { SnapmintPlanTerms } from './snapmint-plans'

/*
 * The per-price offer, without the settings schema: the storefront's buy box runs this in the
 * browser for whichever variant is selected, so it stays free of zod (`./offer` re-exports it
 * for everything else).
 */

/** One provider the product page shows, as the server resolved it. Serialisable. */
export type EmiProviderConfig =
  /** `banks`: the merchant's card EMI banks from Razorpay; null or absent when not read. */
  | { id: 'razorpay'; razorpayKeyId: string | null; banks?: RazorpayEmiBankTerms[] | null }
  | { id: 'cashfree' }
  /** `terms`: the merchant's plans from Snapmint; null when they could not be read. */
  | { id: 'snapmint'; terms: SnapmintPlanTerms[] | null }

/** What the storefront needs to draw offers for any price on the page. Serialisable. */
export type EmiOffersConfig = {
  minPricePaise: number
  /** The providers that are on and ready, in the store's order. */
  providers: EmiProviderConfig[]
}

/** The config with the merchant's Snapmint plans filled in (read by the server after the settings). */
export function withSnapmintTerms(
  config: EmiOffersConfig | null,
  terms: SnapmintPlanTerms[] | null,
): EmiOffersConfig | null {
  if (!config) return null
  return {
    ...config,
    providers: config.providers.map((p) => (p.id === 'snapmint' ? { id: p.id, terms } : p)),
  }
}

/** The config with the merchant's Razorpay card EMI banks filled in (read by the server). */
export function withRazorpayTerms(
  config: EmiOffersConfig | null,
  banks: RazorpayEmiBankTerms[] | null,
): EmiOffersConfig | null {
  if (!config) return null
  return {
    ...config,
    providers: config.providers.map((p) => (p.id === 'razorpay' ? { ...p, banks } : p)),
  }
}

/**
 * Plans worked out from the tenures card EMI and Snapmint commonly offer, as no-cost
 * instalments: what we show when the provider's own terms are not known. Interest is unknown,
 * so it is never claimed either way.
 */
function estimatedPlans(pricePaise: number): EmiPlan[] {
  return EMI_TENURES_MONTHS.map((months) => ({
    months,
    monthlyPaise: monthlyEmiPaise(pricePaise, months),
    downPaymentPaise: null,
    noCost: null,
    extraPaise: null,
  }))
}

/**
 * One provider's plans for a price; null when it has none (Snapmint outside its price range,
 * Razorpay with no bank offering card EMI at this price).
 */
export function providerOfferFor(
  provider: EmiProviderConfig,
  pricePaise: number,
): EmiProviderOffer | null {
  if (provider.id === 'razorpay' && provider.banks) {
    const banks = razorpayBanksFor(pricePaise, provider.banks)
    const plans = bestPlanPerTenure(banks)
    if (plans.length === 0) return null
    return {
      id: provider.id,
      monthlyPaise: Math.min(...plans.map((p) => p.monthlyPaise)),
      estimate: false,
      plans,
      razorpayKeyId: provider.razorpayKeyId,
      banks,
    }
  }
  const own = provider.id === 'snapmint' && provider.terms
  const plans = own
    ? snapmintPlansFor(pricePaise, provider.terms ?? [])
    : estimatedPlans(pricePaise)
  if (plans.length === 0) return null
  return {
    id: provider.id,
    monthlyPaise: Math.min(...plans.map((p) => p.monthlyPaise)),
    estimate: !own,
    plans,
    razorpayKeyId: provider.id === 'razorpay' ? provider.razorpayKeyId : null,
  }
}

/**
 * The offer the line under the price names: the lowest monthly amount. On a tie, a provider's
 * own terms beat an estimate, then the store's order decides.
 */
export function cheapestOffer(offers: readonly EmiProviderOffer[]): EmiProviderOffer | null {
  let best: EmiProviderOffer | null = null
  for (const o of offers) {
    if (
      !best ||
      o.monthlyPaise < best.monthlyPaise ||
      (o.monthlyPaise === best.monthlyPaise && best.estimate && !o.estimate)
    ) {
      best = o
    }
  }
  return best
}

/** The offer for one price, shaped for `EmiOffersBlock`; null below the minimum price or with no plan. */
export function emiOfferFor(
  config: EmiOffersConfig | null,
  pricePaise: number,
): EmiOffersContext | null {
  if (!config || pricePaise <= 0 || pricePaise < config.minPricePaise) return null
  const providers = config.providers
    .map((p) => providerOfferFor(p, pricePaise))
    .filter((o): o is EmiProviderOffer => o !== null)
  const cheapest = cheapestOffer(providers)
  if (!cheapest) return null
  return {
    amountPaise: pricePaise,
    monthlyPaise: cheapest.monthlyPaise,
    cheapest: cheapest.id,
    providers,
  }
}
