/** SOURCE OF TRUTH: EMI & offers app — WHY a price shows EMI or not, and from what price each provider shows (admin's Try a product and minimums). */
import type { EmiOffersContext } from '@commerce/blocks'
import {
  EMI_PROVIDERS,
  type EmiPaymentsView,
  type EmiProvider,
  type EmiWidgetSettings,
  emiOffersConfig,
  emiProviderStatus,
} from './offer'
import { emiOfferFor, providerOfferFor } from './offer-for'

/*
 * Pure, like `./offer`: the admin's "Try a product" asks the API, which runs this on the saved
 * settings, so the reasons come from the same rules the storefront uses (`emiOffersConfig`,
 * `emiOfferFor`, `providerOfferFor`) and are never written twice.
 */

/** Why the whole product page shows no EMI, before any provider is looked at. */
export type EmiBlocked = 'off' | 'product-page-off' | 'no-price' | 'below-lowest'

/** One provider at one price: what it shows, or the first thing that stops it. */
export type EmiProviderVerdict =
  | { id: EmiProvider; state: 'shows'; monthlyPaise: number }
  | { id: EmiProvider; state: 'not-ticked' }
  | { id: EmiProvider; state: 'not-connected' }
  | { id: EmiProvider; state: 'emi-off-at-checkout' }
  | { id: EmiProvider; state: 'below-min'; minPaise: number }
  | { id: EmiProvider; state: 'no-plan' }

export type EmiExplanation = {
  pricePaise: number
  /** The app's lowest product price. */
  lowestPaise: number
  /** Set when nothing shows whatever the providers say. */
  blocked: EmiBlocked | null
  /** Every provider the app knows, in the store's order. */
  providers: EmiProviderVerdict[]
  /** What the product page draws for this price (`EmiOffersBlock`); null when nothing. */
  offer: EmiOffersContext | null
}

/**
 * A provider's own lowest order amount from the EMI app's settings; Cashfree has none of its
 * own, and Velocity's lives in the Velocity app (a price outside it reads as no plan).
 */
function ownMinOf(settings: EmiWidgetSettings, id: EmiProvider): number | null {
  if (id === 'razorpay') return settings.razorpay.minOrderPaise
  if (id === 'snapmint') return settings.snapmint.minOrderPaise
  return null
}

/**
 * From what product price each ticked provider can show: the higher of the app's lowest
 * product price and the provider's own lowest order amount. `raised` when the provider's own
 * amount is the higher one (products between the two show no EMI from it).
 */
export function emiShowsFrom(
  settings: EmiWidgetSettings,
): { id: EmiProvider; fromPaise: number; raised: boolean }[] {
  return EMI_PROVIDERS.filter((id) => settings.providers.includes(id)).map((id) => {
    const own = ownMinOf(settings, id) ?? 0
    return {
      id,
      fromPaise: Math.max(settings.minPricePaise, own),
      raised: own > settings.minPricePaise,
    }
  })
}

function blockedOf(settings: EmiWidgetSettings, pricePaise: number): EmiBlocked | null {
  if (!settings.enabled) return 'off'
  if (!settings.placements.productPage) return 'product-page-off'
  if (pricePaise <= 0) return 'no-price'
  if (pricePaise < settings.minPricePaise) return 'below-lowest'
  return null
}

/**
 * Why one product price shows EMI on the product page or not, with the saved settings and
 * payment settings: the page-wide reason (app off, product page off, below the lowest price)
 * and each provider's own (not ticked, not connected, EMI off at checkout, below its lowest
 * order amount, no plan). `offer` is exactly what `emiOfferFor` gives the storefront, without
 * the plans read from Razorpay or Snapmint (amounts are the plain estimate from the price).
 */
export function explainEmiFor(
  settings: EmiWidgetSettings,
  payments: EmiPaymentsView,
  pricePaise: number,
): EmiExplanation {
  // Each provider is judged as if the app were on, so its own reason shows even while it is off.
  const all = emiOffersConfig({ ...settings, enabled: true }, payments)
  const providers = EMI_PROVIDERS.map((id): EmiProviderVerdict => {
    if (!settings.providers.includes(id)) return { id, state: 'not-ticked' }
    const status = emiProviderStatus(id, payments)
    if (status !== 'ready') return { id, state: status }
    const own = ownMinOf(settings, id)
    if (own !== null && pricePaise < own) return { id, state: 'below-min', minPaise: own }
    const config = all?.providers.find((p) => p.id === id)
    const offer = config ? providerOfferFor(config, pricePaise, all?.display) : null
    return offer
      ? { id, state: 'shows', monthlyPaise: offer.monthlyPaise }
      : { id, state: 'no-plan' }
  })
  const blocked = blockedOf(settings, pricePaise)
  return {
    pricePaise,
    lowestPaise: settings.minPricePaise,
    blocked,
    providers,
    offer: blocked ? null : emiOfferFor(emiOffersConfig(settings, payments), pricePaise),
  }
}
