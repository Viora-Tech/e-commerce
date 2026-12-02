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
import { computeDeliveryEstimate, formatDeliveryRange } from '@commerce/shipping'
import type { CourierLogo } from './delivery-cards'
import { arrivalLabel, type RateWindow } from './rate-dates'
import type { CheckoutRate, CheckoutShipping } from './shipping'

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
  const windows = quote.options.map(windowOf)
  const latest = windows.map((w) => w?.latest ?? null)
  const first = latest.filter((l): l is string => l !== null).sort()[0]
  // Fastest only when one option alone lands first (no news when they all arrive together).
  const fastestAt =
    first && latest.filter((l) => l === first).length === 1 ? latest.indexOf(first) : -1
  const shown = shownAbroad(
    quote.options.map((o) => o.pricePaise),
    fastestAt,
  )
  const options: CheckoutRate[] = quote.options.map((o, i) => {
    const window = windows[i] ?? null
    return {
      id: o.rateId,
      name: o.name.replace(/^shipglobal\b/i, 'ShipGlobal'),
      pricePaise: o.pricePaise,
      dateRange: window ? formatDeliveryRange(window.earliest, window.latest) : null,
      codSurchargePaise: null,
      arrives: window ? arrivalLabel(window, now, policy.timeZone) : null,
      fastest: i === fastestAt,
      logo: o.courier ? (COURIER_APP_LOGOS[o.courier.appId] ?? null) : null,
      more: !shown.has(i),
    }
  })
  return { delivery, rates: { kind: 'rates', options }, parcels: [], arrives: null }
}

/** Options listed before "Show N more" (owner, 2 Dec 2026: like the India checkout). */
const ABROAD_SHOWN = 3

/** Courier apps with a logo in `public/courier-logos/` for their calculated rates. */
const COURIER_APP_LOGOS: Readonly<Record<string, CourierLogo>> = {
  shipglobal: {
    src: '/courier-logos/shipglobal.png',
    alt: 'ShipGlobal',
    light: false,
    initials: 'SG',
  },
}

/**
 * The options shown first abroad: the cheapest, the fastest, then the next cheapest up to three;
 * the rest wait behind "Show N more". Few enough options all show.
 */
export function shownAbroad(prices: readonly number[], fastestAt: number): Set<number> {
  if (prices.length <= ABROAD_SHOWN) return new Set(prices.map((_, i) => i))
  const byPrice = prices.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p || a.i - b.i)
  const shown = new Set<number>([byPrice[0]?.i ?? 0])
  if (fastestAt >= 0) shown.add(fastestAt)
  for (const { i } of byPrice) {
    if (shown.size >= ABROAD_SHOWN) break
    shown.add(i)
  }
  return shown
}
