/** SOURCE OF TRUTH: parcelCost, DELIVERY_ESTIMATE, buildDeliveryRates, estimateDelivery,
 *   estimateDeliveryAbroad, insuranceBeforeGst
 * WHAT:  What packing and delivery cost one parcel of an order, real when known and a cautious
 *        estimate until then. Pure, no database: safe for client components.
 * WHY:   A fresh order used to show courier ₹0 and no packing at all, so it read better than it
 *        would end up (design: docs/superpowers/specs/2026-10-22-profit-design.md §1, §2).
 *        PARCEL_COSTS, per parcel (fulfilment order; an order older than parcels is one):
 *          packing  = the consignment's snapshot (box cost when it was booked or packed), else
 *                     the parcel's box cost now (estimated); a box with no cost, or no box at
 *                     all, counts ₹0 and is flagged "packing cost not set"
 *          delivery = what the courier charged each live consignment, else an estimate:
 *                     0. not booked yet: the courier quote saved at checkout (Delivery
 *                        options), the figure the order's Delivery option card shows; an order
 *                        placed on backup takes the price of a courier that answered after
 *                        checkout stopped waiting (`delivery.lateQuote`), when one did;
 *                     1. the highest real charge in the last 60 days for that courier and
 *                        destination state (any courier, when none is booked yet and the store
 *                        has none switched on);
 *                     2. else the store's default delivery cost per parcel (₹100 out of the box)
 *                     Abroad (address country not IN; order #2575, 12 Dec 2026): step 0 is the
 *                     courier service the shopper paid for at checkout ("Calculated by
 *                     courier", ShipGlobal: `shipping.courier.courierCostPaise`, before GST),
 *                     which also prices a consignment booked with that app before its charge is
 *                     known; step 1 is keyed by country, not state (abroad regions share codes
 *                     with Indian states: US MN vs Manipur), falling back to that courier's, then
 *                     any courier's, highest charge to any country abroad; the ₹100 domestic
 *                     default only when there is none of that, and it is flagged
 *                     (`deliveryDefaultAbroad`) so it never passes silently
 *          messages = one per live consignment (the courier's tracking WhatsApp/SMS); priced
 *                     in order/profit.ts from the store's message charge
 *          insurance = what each live consignment's shipping insurance cost at booking
 *                     (`shipment.insurance_paise`, stored with its 18% GST), before GST like
 *                     the courier charge; nothing before booking or when not insured
 *          No estimate for a parcel of a cancelled order that was never booked, a parcel that
 *          was cancelled, one with nothing to ship (gift cards) or an order with no address to
 *          ship to. A cancelled consignment keeps its packing; its charge does not count
 *          (couriers reverse a cancelled booking).
 * WHERE: order/profit-parcels.ts loads the facts; order/profit.ts sums the parcels.
 */

/** How far back real charges are looked at for a delivery estimate. */
export const DELIVERY_LOOKBACK_DAYS = 60
/** The default delivery cost per parcel until the store sets its own: ₹100. */
export const DEFAULT_DELIVERY_PAISE = 10_000

/**
 * Highest real charge by `courier|state` and `*|state` in India; abroad by `courier|@country`,
 * `*|@country`, `courier|@*` and `*|@*` (any country abroad).
 */
export type DeliveryRates = ReadonlyMap<string, number>

const ANY_COURIER = '*'
const ANY_COUNTRY = '*'
const rateKey = (courier: string, state: string) => `${courier}|${state.toUpperCase()}`
const countryKey = (courier: string, country: string) => `${courier}|@${country.toUpperCase()}`

/** The address is outside India (a missing country is India, as `address.country`'s default). */
export const isAbroadCountry = (country: string | null | undefined): boolean =>
  !!country?.trim() && country.trim().toUpperCase() !== 'IN'

/** The rate table from real charges (one row per consignment or already grouped). */
export function buildDeliveryRates(
  rows: readonly {
    provider: string
    stateCode: string | null
    chargePaise: number
    /** The destination country; missing or IN is India. */
    country?: string | null | undefined
  }[],
): DeliveryRates {
  const out = new Map<string, number>()
  const keep = (key: string, paise: number) => out.set(key, Math.max(out.get(key) ?? 0, paise))
  for (const r of rows) {
    if (r.chargePaise <= 0) continue
    if (isAbroadCountry(r.country)) {
      const country = (r.country as string).trim()
      keep(countryKey(r.provider, country), r.chargePaise)
      keep(countryKey(ANY_COURIER, country), r.chargePaise)
      keep(countryKey(r.provider, ANY_COUNTRY), r.chargePaise)
      keep(countryKey(ANY_COURIER, ANY_COUNTRY), r.chargePaise)
      continue
    }
    if (!r.stateCode) continue
    keep(rateKey(r.provider, r.stateCode), r.chargePaise)
    keep(rateKey(ANY_COURIER, r.stateCode), r.chargePaise)
  }
  return out
}

/**
 * The cautious delivery estimate for a parcel abroad: that courier's highest charge to the
 * country, else any courier's to it, else that courier's (then any courier's) highest charge to
 * any country abroad. Null when the store has shipped nothing abroad lately.
 */
export function estimateDeliveryAbroad(
  rates: DeliveryRates,
  courier: string | null,
  country: string,
): number | null {
  const keys = [
    ...(courier ? [countryKey(courier, country.trim())] : []),
    countryKey(ANY_COURIER, country.trim()),
    ...(courier ? [countryKey(courier, ANY_COUNTRY)] : []),
    countryKey(ANY_COURIER, ANY_COUNTRY),
  ]
  for (const key of keys) {
    const found = rates.get(key)
    if (found !== undefined) return found
  }
  return null
}

/**
 * The cautious delivery estimate for one parcel: that courier's highest charge to the state,
 * else (no courier known) any courier's, else the store's default.
 */
export function estimateDelivery(
  rates: DeliveryRates,
  courier: string | null,
  stateCode: string | null,
  defaultPaise: number,
): number {
  if (stateCode) {
    const found = rates.get(rateKey(courier ?? ANY_COURIER, stateCode))
    if (found !== undefined) return found
  }
  return defaultPaise
}

/** GST on a courier's insurance fee: 18% (as `FEE_GST_BPS` in ./profit). */
const INSURANCE_GST_BPS = 1_800

/**
 * A booking's insurance cost before GST. `shipment.insurance_paise` keeps the price the drawer
 * showed, GST included (Delhivery Protect and route rates add 18%; Shiprocket's figure has it
 * inside); profit leaves GST out as it does for the courier charge.
 */
export function insuranceBeforeGst(paise: number | null | undefined): number {
  if (paise == null || paise <= 0) return 0
  return Math.round((paise * 10_000) / (10_000 + INSURANCE_GST_BPS))
}

/** One consignment of a parcel, as profit reads it. */
export type ParcelShipment = {
  provider: string
  cancelled: boolean
  courierChargePaise: number | null
  packingCostPaise: number | null
  /** Its insurance as booked, GST included; 0 or null when not insured or not known. */
  insurancePaise?: number | null | undefined
}

/** One parcel's facts (PARCEL_COSTS). */
export type ParcelFacts = {
  /** Holds something to ship (not only gift cards). */
  shippable: boolean
  /** The parcel itself was cancelled. */
  cancelled: boolean
  /** Its box's cost now; null when there is no box or the box has no cost set. */
  boxCostPaise: number | null
  /** Consignments, oldest first. */
  shipments: readonly ParcelShipment[]
  /** What checkout's courier quote was for this parcel (Delivery options), when one was saved. */
  quotePaise?: number | null | undefined
  /**
   * The courier app `quotePaise` came from when it is the service the shopper paid for abroad
   * ("Calculated by courier"): a consignment booked with that app whose charge is not known yet
   * counts the quote too. Unset for Delivery options quotes (India keeps its estimate).
   */
  quoteProvider?: string | null | undefined
}

/** What the order around the parcels says. */
export type ParcelOrderContext = {
  orderCancelled: boolean
  /** The order has an address to ship to. */
  shipsToAddress: boolean
  stateCode: string | null
  /** The address's country (`address.country`); missing or IN is India. */
  countryCode?: string | null | undefined
  /** The courier a not-yet-booked parcel would go with (the store's first), if any. */
  defaultCourier: string | null
  rates: DeliveryRates
  defaultDeliveryPaise: number
}

/** One parcel's packing and delivery, and where each came from. */
export type ParcelCost = {
  packingPaise: number
  /** Box cost now, not a snapshot taken at booking or packing. */
  packingEstimated: boolean
  /** No box, or a box with no cost: counted as ₹0. */
  packingMissing: boolean
  courierPaise: number
  /** Some or all of the delivery is an estimate. */
  courierEstimated: boolean
  /** Shipping insurance paid at booking, before GST (0 when none). */
  insurancePaise?: number | undefined
  /**
   * Live consignments counted for the courier charge (cancelled ones skipped): each one costs
   * the store's message charge (order/profit.ts, messages). 0 while nothing is booked.
   */
  liveShipments?: number | undefined
  /**
   * Abroad, with no courier quote and no real charge abroad to go by: delivery is the store's
   * domestic default per parcel, which says little about a parcel abroad.
   */
  deliveryDefaultAbroad?: boolean | undefined
}

/** PARCEL_COSTS for one parcel; null when the parcel costs nothing at all. */
export function parcelCost(p: ParcelFacts, ctx: ParcelOrderContext): ParcelCost | null {
  const booked = p.shipments.length > 0
  const eligible = p.shippable && !p.cancelled && ctx.shipsToAddress && !ctx.orderCancelled
  if (!booked && !eligible) return null

  const snapshot = [...p.shipments].reverse().find((s) => s.packingCostPaise !== null)
  const packingPaise = snapshot?.packingCostPaise ?? p.boxCostPaise ?? 0
  const packingEstimated = !snapshot && p.boxCostPaise !== null
  const packingMissing = !snapshot && p.boxCostPaise === null

  const live = p.shipments.filter((s) => !s.cancelled)
  let courierPaise = 0
  let courierEstimated = false
  const insurancePaise = live.reduce((sum, s) => sum + insuranceBeforeGst(s.insurancePaise), 0)
  const abroad = isAbroadCountry(ctx.countryCode)
  const quote = p.quotePaise != null && p.quotePaise > 0 ? p.quotePaise : null
  let deliveryDefaultAbroad = false
  const estimate = (courier: string | null) => {
    if (!abroad)
      return estimateDelivery(ctx.rates, courier, ctx.stateCode, ctx.defaultDeliveryPaise)
    const found = estimateDeliveryAbroad(ctx.rates, courier, ctx.countryCode as string)
    if (found !== null) return found
    deliveryDefaultAbroad = true
    return ctx.defaultDeliveryPaise
  }
  if (live.length > 0) {
    for (const s of live) {
      if (s.courierChargePaise !== null) courierPaise += Math.max(0, s.courierChargePaise)
      else {
        // Booked with the courier the shopper paid for abroad: its checkout quote until billed.
        courierPaise +=
          quote !== null && p.quoteProvider && s.provider === p.quoteProvider
            ? quote
            : estimate(s.provider)
        courierEstimated = true
      }
    }
  } else if (eligible) {
    // Not booked yet: checkout's own quote beats the cautious state-wide maximum (it was over 5x).
    // Abroad the store's first courier is a domestic one: the app the shopper paid, else any.
    courierPaise = quote ?? estimate(abroad ? (p.quoteProvider ?? null) : ctx.defaultCourier)
    courierEstimated = true
  }
  return {
    packingPaise,
    packingEstimated,
    packingMissing,
    courierPaise,
    courierEstimated,
    insurancePaise,
    liveShipments: live.length,
    ...(deliveryDefaultAbroad ? { deliveryDefaultAbroad } : {}),
  }
}
