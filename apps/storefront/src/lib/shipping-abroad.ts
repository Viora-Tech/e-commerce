import 'server-only'
import {
  type CourierQuoter,
  type DeliveryEstimate,
  quoteCartShipping,
  type ShippingRateOption,
  type ShippingSettings,
  toShippingPolicy,
} from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import {
  computeDeliveryEstimate,
  formatDeliveryRange,
  type RateOption,
  type RateQuery,
  type ShippingProvider,
} from '@commerce/shipping'
import { arrivalLabel, type RateWindow } from './rate-dates'
import type { CheckoutRate, CheckoutShipping } from './shipping'

/**
 * A courier app's services for one parcel abroad: every service it quotes, or its one price
 * as a single service when it only quotes one. Empty when it has no price.
 */
export async function providerOptions(
  provider: ShippingProvider,
  query: RateQuery,
): Promise<RateOption[]> {
  if (provider.quoteOptions) return provider.quoteOptions(query)
  const one = provider.quoteRate ? await provider.quoteRate(query) : null
  if (!one) return []
  return [
    {
      serviceId: '',
      serviceLabel: provider.label,
      carrier: null,
      pricePaise: one.pricePaise,
      minTransitDays: one.minTransitDays,
      maxTransitDays: one.maxTransitDays,
      codAvailable: false,
      charges: [],
      chargeableWeightGrams: null,
    },
  ]
}

/**
 * An address abroad: the country zones' rates for the cart (`placeOrder` prices the same), with
 * no Indian courier asked and no cash on delivery. A "Calculated by courier" rate shows each
 * service the courier quoted, with its own days; a courier that gave no price says shipping is
 * not available here, never ₹0. A rate with its own transit days shows its dates; others show
 * none, as the store's Indian dispatch days do not say when a parcel abroad lands.
 * `delivery` stands in as "serviceable, prepaid only" for the rest of the checkout.
 */
export async function abroadShipping(
  tx: StoreTx,
  storeId: string,
  cartId: string,
  to: { pincode: string; stateCode: string; countryCode?: string | undefined },
  settings: ShippingSettings,
  /** Prices "Calculated by courier" rates (`storeCourierQuoter` in ./shipping). */
  quoter: CourierQuoter,
): Promise<CheckoutShipping> {
  const delivery: DeliveryEstimate = {
    ok: true,
    serviceable: true,
    pincode: to.pincode,
    codAvailable: false,
    dateRange: '',
    earliestDate: '',
    latestDate: '',
    dispatchDate: '',
    dispatchLabel: '',
    dispatchesToday: false,
    fallback: true,
    provider: 'abroad',
  }
  const quote = await quoteCartShipping(
    { storeId, tx },
    cartId,
    { pincode: to.pincode, stateCode: to.stateCode, countryCode: to.countryCode },
    { courier: { storeId, quoter } },
  )
  if (quote.kind === 'not_configured') {
    return { delivery, rates: { kind: 'free' }, parcels: [], arrives: null }
  }
  if (quote.kind === 'no_rates') {
    const courierUnavailable = quote.courierUnavailable === true
    return { delivery, rates: { kind: 'none', courierUnavailable }, parcels: [], arrives: null }
  }
  const policy = toShippingPolicy(settings)
  const now = new Date()
  const windowOf = (o: ShippingRateOption): RateWindow | null => {
    if (o.minTransitDays === null || o.maxTransitDays === null) return null
    try {
      const e = computeDeliveryEstimate({
        now,
        minTransitDays: o.minTransitDays,
        maxTransitDays: o.maxTransitDays,
        policy,
      })
      return { earliest: e.earliestDate, latest: e.latestDate, source: 'rate' }
    } catch {
      return null
    }
  }
  const options: CheckoutRate[] = quote.options.map((o) => {
    const window = windowOf(o)
    return {
      id: o.rateId,
      name: o.name,
      pricePaise: o.pricePaise,
      dateRange: window ? formatDeliveryRange(window.earliest, window.latest) : null,
      codSurchargePaise: null,
      arrives: window ? arrivalLabel(window, now, policy.timeZone) : null,
      fastest: false,
    }
  })
  return { delivery, rates: { kind: 'rates', options }, parcels: [], arrives: null }
}
