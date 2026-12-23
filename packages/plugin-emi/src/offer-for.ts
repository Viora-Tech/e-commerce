import type {
  EmiBankOffer,
  EmiOfferDisplay,
  EmiOffersContext,
  EmiPlan,
  EmiProviderOffer,
} from '@commerce/blocks'
import { EMI_TENURES_MONTHS, monthlyEmiPaise } from '@commerce/core/emi'
import { bestPlanPerTenure, type RazorpayEmiBankTerms, razorpayBanksFor } from './razorpay-plans'
import { type SnapmintPlanTerms, snapmintPlansFor } from './snapmint-plans'
import { type VelocityParts, velocityPlansFor } from './velocity-plans'

export type { RazorpayEmiBankTerms } from './razorpay-plans'
export type { SnapmintPlanTerms } from './snapmint-plans'
export type { VelocityParts } from './velocity-plans'

/*
 * The per-price offer, without the settings schema: the storefront's buy box runs this in the
 * browser for whichever variant is selected, so it stays free of zod (`./offer` re-exports it
 * for everything else).
 */

/**
 * One provider the product page shows, as the server resolved it. Serialisable. `minPaise`: the
 * merchant's lowest order amount for this provider (absent: only the app's own minimum).
 */
export type EmiProviderConfig =
  /** `banks`: the merchant's card EMI banks from Razorpay; null or absent when not read. */
  | {
      id: 'razorpay'
      razorpayKeyId: string | null
      banks?: RazorpayEmiBankTerms[] | null
      minPaise?: number | undefined
    }
  | { id: 'cashfree' }
  /**
   * `terms`: the merchant's plans from Snapmint; null when they could not be read. `fee`: the
   * shop adds a fee for paying with Snapmint at checkout, so no plan is No Cost (22 Dec 2026).
   */
  | {
      id: 'snapmint'
      terms: SnapmintPlanTerms[] | null
      minPaise?: number | undefined
      fee?: boolean | undefined
    }
  /**
   * Velocity pay later (22 Dec 2026): the plan the merchant picked in the Velocity app (`parts`:
   * Pay in 3, 4 or 6) and its optional order limits (`minPaise`, `maxPaise`; absent: none).
   * `fee`: the shop adds a fee for paying with Velocity, so the plan is never No Cost.
   */
  | {
      id: 'velocity'
      parts: VelocityParts
      minPaise?: number | null | undefined
      maxPaise?: number | null | undefined
      fee?: boolean | undefined
      /**
       * Velocity is on its Sandbox keys (23 Dec 2026): only the store's staff may see it, so the
       * storefront drops it for shoppers (`emiForBuyer`) before the page is drawn.
       */
      staffOnly?: boolean | undefined
    }

/** What the widget shows besides the plans (`emiDisplayOf` in `./offer`). Serialisable. */
export type EmiDisplayConfig = {
  /** Razorpay tenures shown as No Cost EMI (₹0 interest). Display only. */
  noCostMonths: number[]
  /** The merchant's offers line; null hides it. */
  offersText: string | null
  /** "Secured by Razorpay" under the widget. */
  securedBy: boolean
  /** Snapmint's part paid now in its plans. */
  showDownPayment: boolean
  /** Razorpay's card EMI kinds shoppers can use. */
  cardKinds: { credit: boolean; debit: boolean }
  /** Razorpay's cardless EMI or pay later is on: said in the Cardless tab. */
  laterAtPayment: boolean
}

/** Where the store shows the offer. Serialisable. */
export type EmiPlacementsConfig = {
  productPage: boolean
  cart: boolean
  checkout: boolean
  tiles: boolean
  offersLine: boolean
  securedBy: boolean
}

/** What the storefront needs to draw offers for any price on the page. Serialisable. */
export type EmiOffersConfig = {
  minPricePaise: number
  /** The providers that are on and ready, in the store's order. */
  providers: EmiProviderConfig[]
  /** Absent on configs built before 9 Dec 2026: everything shows as it did. */
  display?: EmiDisplayConfig | undefined
  placements?: EmiPlacementsConfig | undefined
}

/** The config with the merchant's Snapmint plans filled in (read by the server after the settings). */
export function withSnapmintTerms(
  config: EmiOffersConfig | null,
  terms: SnapmintPlanTerms[] | null,
): EmiOffersConfig | null {
  if (!config) return null
  return {
    ...config,
    providers: config.providers.map((p) => (p.id === 'snapmint' ? { ...p, terms } : p)),
  }
}

/**
 * The config this visitor may see: a provider marked `staffOnly` (Velocity on its Sandbox keys)
 * only for the store's staff. Null when nothing is left, as when no provider is ready.
 */
export function emiForBuyer(
  config: EmiOffersConfig | null,
  buyer: { staff: boolean },
): EmiOffersConfig | null {
  if (!config || buyer.staff) return config
  const providers = config.providers.filter((p) => !('staffOnly' in p && p.staffOnly === true))
  if (providers.length === config.providers.length) return config
  return providers.length === 0 ? null : { ...config, providers }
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

/** Snapmint's own plans run to 6 months; the longer common tenures are card EMI's. */
const SNAPMINT_TENURES_MONTHS = [3, 6] as const

/**
 * Plans worked out from the tenures card EMI and Snapmint commonly offer, as no-cost
 * instalments: what we show when the provider's own terms are not known. Interest is unknown,
 * so it is never claimed either way.
 */
function estimatedPlans(pricePaise: number, tenures: readonly number[]): EmiPlan[] {
  return tenures.map((months) => ({
    months,
    monthlyPaise: monthlyEmiPaise(pricePaise, months),
    downPaymentPaise: null,
    noCost: null,
    extraPaise: null,
  }))
}

/** A plan the merchant made No Cost EMI: the price split evenly, nothing added. Display only. */
function noCostPlan(plan: EmiPlan, pricePaise: number): EmiPlan {
  return {
    ...plan,
    monthlyPaise: Math.ceil(pricePaise / plan.months),
    noCost: true,
    extraPaise: null,
  }
}

/** The banks with the merchant's No Cost EMI months applied and the card kinds they turned off left out. */
function shownBanks(
  banks: EmiBankOffer[],
  pricePaise: number,
  display: EmiDisplayConfig | undefined,
): EmiBankOffer[] {
  const months = display?.noCostMonths ?? []
  const kinds = display?.cardKinds ?? { credit: true, debit: true }
  return banks
    .filter((b) => (b.debit ? kinds.debit : kinds.credit))
    .map((b) => {
      const plans = b.plans.map((p) => (months.includes(p.months) ? noCostPlan(p, pricePaise) : p))
      return { ...b, plans, monthlyPaise: Math.min(...plans.map((p) => p.monthlyPaise)) }
    })
}

/**
 * One provider's plans for a price; null when it has none (below the merchant's lowest order
 * amount for it, Snapmint outside its price range, Razorpay with no bank offering card EMI at
 * this price). `display` applies the merchant's No Cost EMI months and card kinds to Razorpay.
 */
export function providerOfferFor(
  provider: EmiProviderConfig,
  pricePaise: number,
  display?: EmiDisplayConfig | undefined,
): EmiProviderOffer | null {
  if ('minPaise' in provider && provider.minPaise && pricePaise < provider.minPaise) return null
  if (provider.id === 'velocity') {
    const plans = velocityPlansFor(
      pricePaise,
      {
        parts: provider.parts,
        minPaise: provider.minPaise ?? null,
        maxPaise: provider.maxPaise ?? null,
      },
      provider.fee === true,
    )
    const plan = plans[0]
    if (!plan) return null
    return {
      id: provider.id,
      monthlyPaise: plan.monthlyPaise,
      estimate: false,
      plans,
      razorpayKeyId: null,
    }
  }
  if (provider.id === 'razorpay' && provider.banks) {
    const banks = shownBanks(razorpayBanksFor(pricePaise, provider.banks), pricePaise, display)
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
  const months = provider.id === 'razorpay' ? (display?.noCostMonths ?? []) : []
  const plans = (
    own
      ? snapmintPlansFor(pricePaise, provider.terms ?? [])
      : estimatedPlans(
          pricePaise,
          provider.id === 'snapmint' ? SNAPMINT_TENURES_MONTHS : EMI_TENURES_MONTHS,
        )
  )
    .map((p) => (months.includes(p.months) ? noCostPlan(p, pricePaise) : p))
    .map((p) =>
      provider.id === 'snapmint' && provider.fee && p.noCost ? { ...p, noCost: false } : p,
    )
  if (plans.length === 0) return null
  return {
    id: provider.id,
    monthlyPaise: Math.min(...plans.map((p) => p.monthlyPaise)),
    estimate: !own,
    plans,
    razorpayKeyId: provider.id === 'razorpay' ? provider.razorpayKeyId : null,
  }
}

/** The display a shopper's sheet needs, from the config's (absent: the look before 9 Dec 2026). */
function offerDisplay(display: EmiDisplayConfig | undefined): EmiOfferDisplay | undefined {
  if (!display) return undefined
  return {
    offersText: display.offersText,
    securedBy: display.securedBy,
    showDownPayment: display.showDownPayment,
    laterAtPayment: display.laterAtPayment,
  }
}

/**
 * The offer the line under the price names: the lowest monthly amount. On a tie, a provider's
 * own terms beat an estimate, then the store's order decides. Velocity's parts are not monthly
 * amounts, so it is named only when no provider has a monthly plan for the price.
 */
export function cheapestOffer(offers: readonly EmiProviderOffer[]): EmiProviderOffer | null {
  const monthly = offers.filter((o) => o.id !== 'velocity')
  let best: EmiProviderOffer | null = null
  for (const o of monthly.length > 0 ? monthly : offers) {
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
    .map((p) => providerOfferFor(p, pricePaise, config.display))
    .filter((o): o is EmiProviderOffer => o !== null)
  const cheapest = cheapestOffer(providers)
  if (!cheapest) return null
  return {
    amountPaise: pricePaise,
    monthlyPaise: cheapest.monthlyPaise,
    cheapest: cheapest.id,
    providers,
    ...(config.display ? { display: offerDisplay(config.display) } : {}),
  }
}
