import {
  computeDeliveryEstimate,
  type DispatchPolicy,
  describeCourierFailure,
  type OwnCourierAccount,
  type RateCharge,
  type RateOption,
  type RateQuery,
  type ShippingProvider,
  servesDestination,
} from '@commerce/shipping'
import { assignBadges } from './courier-badges'
import type { CourierCover } from './delivery-options/protect'
import type { ProtectCategory } from './delivery-options/protect-categories'
import type { InsuranceSource } from './delivery-options/routes'

export { assignBadges }

/**
 * Multi-courier rate comparison and booking-rule selection for the Create
 * shipment flow (order page, Orders → Shipments, bulk booking). Pure functions
 * over whatever couriers the store connected - no database, no clock - so the
 * flow, the bulk booking service and the tests all run the same code.
 *
 * One row per bookable service: a courier with `quoteOptions` gets a row for each one
 * (Delhivery Surface and Express; every carrier inside Shiprocket or RapidShyp, named
 * "Delhivery Surface (Shiprocket)" so the merchant sees who carries it and who books it),
 * and the row's `serviceId` goes back into the booking. A courier with only `quoteRate`
 * gets one row, as before. A courier without a live price still gets a row - transit
 * time from serviceability, price left null and shown as "rate on booking" rather than
 * guessed at.
 */

/**
 * Why a courier can't take this parcel, when it can't. `not_serviceable`: it said no to the
 * PIN code. `no_cod`: it serves the PIN but not cash on delivery, and this parcel is COD.
 * `unreachable`: neither its rate nor its serviceability call answered.
 */
export type CourierProblem = 'not_serviceable' | 'no_cod' | 'unreachable'

export type CourierRateRow = {
  /** Unique per row: the courier's id, plus its service when it quoted several. */
  optionKey: string
  providerId: string
  /** The connected courier account's name ("Shiprocket"): what the rate table groups by. */
  providerName: string
  /** What the merchant reads: "Delhivery Surface", "Bluedart Air (Shiprocket)". */
  providerLabel: string
  /** Passed back when booking this row; null books the courier's own default. */
  serviceId: string | null
  /** What the courier itemised in its price; empty when it gave a total only. */
  charges: RateCharge[]
  chargeableWeightGrams: number | null
  /** Null when this courier has no live price quote for this route ("rate on booking"). */
  pricePaise: number | null
  minTransitDays: number | null
  maxTransitDays: number | null
  /** Null when serviceability did not answer. */
  codAvailable: boolean | null
  /** Null when this courier can take the parcel. A row with a problem is never recommended. */
  problem: CourierProblem | null
  /** The courier's own reason, or the app's wording for a failure. Never shown to shoppers. */
  problemDetail: string | null
  /** Latest expected delivery date, "YYYY-MM-DD", once `datedCourierRows` has run. */
  deliveryBy: string | null
  /** True when `deliveryBy` comes from the store's usual transit days, not the courier. */
  etaFromSettings: boolean
  badges: Array<'cheapest' | 'fastest' | 'recommended'>
  /** Booked at the courier's counter (India Post): the merchant types the tracking number. */
  needsTrackingNumber?: boolean | undefined
  /** The service and the carrier behind it, as the courier named them (aggregators). */
  serviceLabel?: string | null | undefined
  carrier?: string | null | undefined
  /**
   * The merchant's own courier account inside this aggregator (their Delhivery in Shipway). Its
   * price is the direct courier app's. Never badged or picked by a rule, and not shown as insured.
   */
  ownAccount?: boolean | undefined
  /** Delivery options app: the exact route the shopper's price was quoted on. */
  chosenAtCheckout?: boolean | undefined
  /**
   * This service gave no tracking number for this PIN code in the last 24 hours (RapidShyp lists
   * Amazon Shipping Surface and then cannot book it, #2627): when, and the courier's words. The
   * booking screen puts the row last and asks before booking it.
   */
  failedRecently?: { at: string; reason: string } | undefined
  /**
   * What shipping insurance adds to this row when the merchant turns it on (Create shipment's
   * drawer, `rowInsurance`). `courier`: already inside `pricePaise` (the quote itemised it).
   * Null: no rate is known for this route, so insurance is not priced.
   */
  insurance?: RowInsurance | null | undefined
  /** What this courier pays if the parcel is lost, insured or not (`rowCover`). */
  cover?: RowCover | undefined
}

/**
 * A rate row's cover for this parcel: its declared value, the courier's terms (`CourierCover`:
 * cover cap, uninsured refund limit, fragile, used goods, claim excess; null where unknown),
 * and whether the parcel holds used or open-box products.
 */
export type RowCover = CourierCover & { valuePaise: number; hasUsedItems: boolean }

/** A rate row's shipping insurance: where its price comes from, and the price. */
export type RowInsurance = {
  source: InsuranceSource
  /** The fee before tax, and its 18% GST (0 when the courier's own quote line carried it). */
  feePaise: number
  gstPaise: number
  /** Fee + GST: what insurance adds to the row's price. */
  pricePaise: number
  /** One GST-inclusive figure (Shiprocket's 1.05%): shown as one line, incl. GST. */
  gstIncluded: boolean
  /** From a published rate the courier's bill can differ from (RapidShyp): "Insurance (est.)". */
  estimate: boolean
  /** Delhivery Protect: the parcel's category key and rate in basis points. */
  protectCategory: ProtectCategory | null
  protectBps: number | null
  /** The rate the fee was worked out at (basis points of the value); null for the courier's own
   *  line or a route minimum. See `InsuranceQuote.rateBps`. */
  rateBps: number | null
}

/**
 * Ask every connected courier for its price, transit time and COD support on one route.
 * One courier's failure (timeout, auth, a route it doesn't serve) never blanks the rest of
 * the table - it just gets a row that says why.
 */
export async function compareCourierRates(
  providers: ShippingProvider[],
  query: RateQuery,
): Promise<CourierRateRow[]> {
  const [rows, own] = await Promise.all([
    Promise.all(providers.map((provider) => quoteOneCourier(provider, query))),
    Promise.all(providers.map((provider) => ownAccountsOf(provider, query))),
  ])
  const quoted = rows.flat()
  const extra = providers.flatMap((provider, i) =>
    (own[i] ?? []).map((account) => ownAccountRow(provider, account, quoted)),
  )
  return assignBadges([...quoted, ...extra])
}

/** An aggregator's list of the merchant's own accounts; none when it has none or did not answer. */
async function ownAccountsOf(
  provider: ShippingProvider,
  query: RateQuery,
): Promise<OwnCourierAccount[]> {
  if (!provider.ownAccounts || !servesDestination(provider, query.destinationCountry)) return []
  return provider.ownAccounts().catch(() => [])
}

/** "Waimers Delhivery Express" is the Express service; null when the name does not say. */
const serviceOf = (title: string): 'surface' | 'express' | null => {
  const said = [/surface/i.test(title), /express|\bair\b/i.test(title)]
  if (said[0] === said[1]) return null
  return said[0] ? 'surface' : 'express'
}

/**
 * The merchant's own account as a row. The aggregator gives no price for it, so price, days and
 * any refusal come from the same courier's own app for the same service ("Surface"), when that app
 * is connected; otherwise the price stays null ("rate on booking").
 */
function ownAccountRow(
  provider: ShippingProvider,
  account: OwnCourierAccount,
  quoted: readonly CourierRateRow[],
): CourierRateRow {
  const courierId = account.courierName.toLowerCase().replace(/[^a-z0-9]/g, '')
  const direct = quoted.filter((r) => r.providerId === courierId && courierId !== provider.id)
  const service = serviceOf(account.title)
  const same = service && direct.find((r) => r.serviceLabel?.toLowerCase().includes(service))
  const refused = direct.find((r) => r.problem !== null && r.serviceId === null)
  const source = same || refused || null
  return {
    ...emptyRow(provider),
    optionKey: `${provider.id}:${account.serviceId}`,
    providerLabel: `${account.title} (${provider.label})`,
    serviceId: account.serviceId,
    serviceLabel: account.title,
    carrier: account.courierName,
    ownAccount: true,
    ...(source
      ? {
          charges: source.charges,
          chargeableWeightGrams: source.chargeableWeightGrams,
          pricePaise: source.pricePaise,
          minTransitDays: source.minTransitDays,
          maxTransitDays: source.maxTransitDays,
          codAvailable: source.codAvailable,
          problem: source.problem,
          problemDetail: source.problemDetail,
        }
      : {}),
  }
}

/**
 * A courier that lists its services (`quoteOptions`: Delhivery Surface and Express, an
 * aggregator's carriers) answered with only its one plain row (`quoteSingle`, no service): its
 * service list failed on this ask (a timeout or a 429 while a bulk batch asked every courier
 * for every order at once), not a "no". That row books the courier's own default service, so
 * it can never be the route a shopper chose at checkout (`bookingPlan` matches the service),
 * and the services the order page lists are missing. Asking that parcel again alone fixes it.
 */
export function lostServiceList(
  rows: readonly CourierRateRow[],
  providers: readonly ShippingProvider[],
): boolean {
  return rows.some(
    (row) =>
      row.serviceId === null &&
      row.problem === null &&
      Boolean(providers.find((p) => p.id === row.providerId)?.quoteOptions),
  )
}

/**
 * Quote many parcels (bulk Create shipment) `limit` at a time instead of all at once, so a
 * batch does not burst every courier's API with every order's calls; then ask once more, one
 * by one, for each parcel whose answer `lost` something (`lostServiceList`), the way the order
 * page asks for one parcel. A second ask that fails keeps the first answer. Answers stay in
 * the order of `items`.
 */
export async function quoteInTurns<T, R>(
  items: readonly T[],
  limit: number,
  quote: (item: T) => Promise<R>,
  lost: (answer: R) => boolean,
): Promise<R[]> {
  const answers: R[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    for (let i = next++; i < items.length; i = next++) answers[i] = await quote(items[i] as T)
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
  for (const [i, answer] of answers.entries()) {
    if (!lost(answer)) continue
    answers[i] = await quote(items[i] as T).catch(() => answer)
  }
  return answers
}

/** "Delhivery Surface" for a direct courier, "Bluedart Air (Shiprocket)" through an
 *  aggregator: the carrier first, who books it in brackets. */
export function rateOptionLabel(providerLabel: string, option: RateOption): string {
  return option.carrier === null
    ? `${providerLabel} ${option.serviceLabel}`
    : `${option.serviceLabel} (${providerLabel})`
}

/** What the merchant reads when a courier does not go where this parcel goes at all. */
const OUTSIDE_COVERAGE = {
  domestic: 'Delivers within India only.',
  international: 'Ships from India to other countries only.',
}

async function quoteOneCourier(
  provider: ShippingProvider,
  query: RateQuery,
): Promise<CourierRateRow[]> {
  /* Coverage is declared, so it is answered without a call: a domestic courier is never sent
     a foreign postal code, an export-only one (DHL Express, FedEx) never an Indian PIN. */
  if (!servesDestination(provider, query.destinationCountry)) {
    return [
      {
        ...emptyRow(provider),
        problem: 'not_serviceable',
        problemDetail:
          OUTSIDE_COVERAGE[provider.coverage === 'international' ? 'international' : 'domestic'],
      },
    ]
  }
  const rows = (provider.quoteOptions && (await quoteEveryService(provider, query))) || [
    await quoteSingle(provider, query),
  ]
  return provider.requiresTrackingNumber
    ? rows.map((r) => ({ ...r, needsTrackingNumber: true }))
    : rows
}

/**
 * One row per service the courier offers, or null when the options call failed or came back
 * empty, so the caller falls back to the single-quote row (which says why it can't book).
 * Serviceability is asked alongside, as for one row: it is what says "no" to a PIN code
 * and, for a courier whose options don't say, whether cash on delivery is collected.
 */
async function quoteEveryService(
  provider: ShippingProvider,
  query: RateQuery,
): Promise<CourierRateRow[] | null> {
  const quoteOptions = provider.quoteOptions as NonNullable<ShippingProvider['quoteOptions']>
  const [listed, served] = await Promise.allSettled([
    quoteOptions.call(provider, query),
    provider.checkServiceability(serviceabilityQuery(query)),
  ])
  const options = listed.status === 'fulfilled' ? listed.value : []
  const service = served.status === 'fulfilled' ? served.value : null
  if (!options.length || (service && !service.serviceable)) return null
  return options.map((o) => {
    const codAvailable = o.codAvailable ?? service?.codAvailable ?? null
    const row: CourierRateRow = {
      optionKey: `${provider.id}:${o.serviceId}`,
      providerId: provider.id,
      providerName: provider.label,
      providerLabel: rateOptionLabel(provider.label, o),
      serviceId: o.serviceId,
      serviceLabel: o.serviceLabel,
      carrier: o.carrier,
      charges: o.charges,
      chargeableWeightGrams: o.chargeableWeightGrams,
      pricePaise: o.pricePaise,
      minTransitDays: o.minTransitDays,
      maxTransitDays: o.maxTransitDays,
      codAvailable,
      problem: null,
      problemDetail: null,
      deliveryBy: null,
      etaFromSettings: false,
      badges: [],
    }
    return query.paymentMode === 'cod' && codAvailable === false
      ? { ...row, problem: 'no_cod' as const }
      : row
  })
}

/** The serviceability question that goes alongside a rate question on the same route. */
const serviceabilityQuery = (query: RateQuery) => ({
  originPincode: query.originPincode,
  destinationPincode: query.destinationPincode,
  weightGrams: query.weightGrams,
  ...(query.destinationCountry ? { destinationCountry: query.destinationCountry } : {}),
  ...(query.destinationCity ? { destinationCity: query.destinationCity } : {}),
})

/** A courier's one row before anything is known about the route. */
function emptyRow(provider: ShippingProvider): CourierRateRow {
  return {
    optionKey: provider.id,
    providerId: provider.id,
    providerName: provider.label,
    providerLabel: provider.label,
    serviceId: null,
    charges: [],
    chargeableWeightGrams: null,
    pricePaise: null,
    minTransitDays: null,
    maxTransitDays: null,
    codAvailable: null,
    problem: null,
    problemDetail: null,
    deliveryBy: null,
    etaFromSettings: false,
    badges: [],
  }
}

async function quoteSingle(provider: ShippingProvider, query: RateQuery): Promise<CourierRateRow> {
  const base = emptyRow(provider)
  /* Both questions at once: the rate call carries the price, serviceability carries COD
     support and the "no" for a PIN code the courier does not reach. */
  const [quoted, served] = await Promise.allSettled([
    provider.quoteRate ? provider.quoteRate(query) : Promise.resolve(null),
    provider.checkServiceability(serviceabilityQuery(query)),
  ])
  const quote = quoted.status === 'fulfilled' ? quoted.value : null
  const service = served.status === 'fulfilled' ? served.value : null

  if (!quote && !service) {
    const failure = served.status === 'rejected' ? served.reason : null
    return { ...base, problem: 'unreachable', problemDetail: describeCourierFailure(failure) }
  }
  if (service && !service.serviceable) {
    return { ...base, problem: 'not_serviceable', problemDetail: service.reason }
  }
  const row: CourierRateRow = {
    ...base,
    pricePaise: quote?.pricePaise ?? null,
    minTransitDays: quote?.minTransitDays ?? service?.minTransitDays ?? null,
    maxTransitDays: quote?.maxTransitDays ?? service?.maxTransitDays ?? null,
    codAvailable: service ? service.codAvailable : null,
  }
  if (query.paymentMode === 'cod' && row.codAvailable === false) {
    return { ...row, problem: 'no_cod' }
  }
  return row
}

/**
 * Turn each bookable row's transit days into a delivery date with the store's dispatch
 * calendar (cutoff, working days, holidays). A courier that gave no transit time gets the
 * store's usual one, flagged `etaFromSettings` so the flow can say it is an estimate.
 */
export function datedCourierRows(
  rows: CourierRateRow[],
  policy: DispatchPolicy & { defaultMinTransitDays: number; defaultMaxTransitDays: number },
  now: Date,
): CourierRateRow[] {
  return rows.map((r) => {
    if (r.problem) return r
    const fromSettings = r.minTransitDays === null || r.maxTransitDays === null
    try {
      const estimate = computeDeliveryEstimate({
        now,
        minTransitDays: r.minTransitDays ?? policy.defaultMinTransitDays,
        maxTransitDays: r.maxTransitDays ?? policy.defaultMaxTransitDays,
        policy,
      })
      return { ...r, deliveryBy: estimate.latestDate, etaFromSettings: fromSettings }
    } catch {
      // A calendar with no working days cannot produce a date; the row stays undated.
      return r
    }
  })
}

export type CourierBookingRule =
  | { mode: 'cheapest' }
  | { mode: 'fastest' }
  | { mode: 'preferred'; providerId: string }
  | {
      mode: 'per_zone'
      /** First matching zone wins; a destination matching none uses `fallback`. */
      zones: Array<{ stateCodes: string[]; providerId: string }>
      fallback: 'cheapest' | 'fastest'
    }

/**
 * Which connected courier should book an order, from the store's default
 * rule. `rows` should come from `compareCourierRates` for the same route so
 * cheapest/fastest reflect real quotes; falls back to the first connected
 * courier when the rule can't resolve one (an empty comparison, or a
 * preferred/zone courier that is no longer connected).
 */
export function chooseCourier(
  rows: CourierRateRow[],
  providers: ShippingProvider[],
  rule: CourierBookingRule,
  destination?: { stateCode?: string | null | undefined } | undefined,
): ShippingProvider | null {
  const byId = (id: string) => providers.find((p) => p.id === id) ?? null

  if (rule.mode === 'preferred') return byId(rule.providerId) ?? providers[0] ?? null

  if (rule.mode === 'per_zone') {
    const state = destination?.stateCode?.trim().toUpperCase()
    const zone = state ? rule.zones.find((z) => z.stateCodes.includes(state)) : undefined
    const zoned = zone ? byId(zone.providerId) : null
    if (zoned) return zoned
    return chooseCourier(rows, providers, { mode: rule.fallback }, destination)
  }

  const byBadge = (badge: 'cheapest' | 'fastest') => rows.find((r) => r.badges.includes(badge))
  const primary = rule.mode === 'fastest' ? byBadge('fastest') : byBadge('cheapest')
  const secondary = rule.mode === 'fastest' ? byBadge('cheapest') : byBadge('fastest')
  const pick = primary ?? secondary
  return (pick && byId(pick.providerId)) || providers[0] || null
}
