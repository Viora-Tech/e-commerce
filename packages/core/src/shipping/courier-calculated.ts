/** SOURCE OF TRUTH: "Calculated by courier" shipping rates — WHAT: turns a zone rate that names a courier app into one fixed-price rate per courier service, from a live quote on the cart's weight and the address abroad (short timeout, brief in-memory cache) / WHY: the pure rate engine (rates.ts) never calls a courier, and a courier that does not answer must never become a ₹0 rate */
import type { OrderCourierPick, StoreTx } from '@commerce/db'
import type { RateOption } from '@commerce/shipping'
import type { CartParcel, PackageDimensionsCm } from './parcel'
import type { ProfileCartPart, ShippingProfileInput } from './profiles'
import {
  destinationCountry,
  HOME_COUNTRY,
  type ShippingDestination,
  type ShippingZoneInput,
  type ShippingZoneRateInput,
  zoneScore,
} from './rates'

/** What a courier app is asked for one parcel. */
export type CourierQuoteQuery = {
  appId: string
  countryCode: string
  postcode: string
  /** What the courier bills: the heavier of actual (with packing) and the box's volumetric. */
  weightGrams: number
  valuePaise: number
  /** The box the booking would pack it in, when known. */
  dimensionsCm?: PackageDimensionsCm | null | undefined
}

/** A profile part's parcel as booking would pack it (`cartParcelFor`), for its courier quote. */
export type CourierParcel = Pick<CartParcel, 'billedGrams' | 'dimensionsCm'>

/**
 * The weight and box a courier is asked to price a profile part on: the parcel's billed weight
 * (box volumetric vs products plus packing, #2575), never below the products' own weight (a
 * line with no weight makes the parcel guess 500 g). No parcel: the products' weight, as before.
 */
export function courierParcelFor(
  partWeightGrams: number,
  parcel: CourierParcel | undefined,
): { weightGrams: number; dimensionsCm: PackageDimensionsCm | null } {
  if (!parcel) return { weightGrams: partWeightGrams, dimensionsCm: null }
  return {
    weightGrams: Math.max(partWeightGrams, parcel.billedGrams),
    dimensionsCm: parcel.dimensionsCm,
  }
}

/**
 * Asks the courier app live (the app layer holds the registry and the settings secret). Throws
 * or answers `[]` when it has no price; never called for an address in India.
 */
export type CourierQuoter = (tx: StoreTx, query: CourierQuoteQuery) => Promise<RateOption[]>

/** The store the quotes are for (the cache key) and how to ask the courier. */
export type CourierQuoting = { storeId: string; quoter: CourierQuoter }

/** Checkout waits this long for the courier; slower is "shipping isn't available". */
const COURIER_QUOTE_TIMEOUT_MS = 6_000
/** A price is reused this long, so placing the order charges what checkout showed. */
const COURIER_QUOTE_TTL_MS = 15 * 60_000
/** A courier that failed is not asked again for this long (one slow courier, many shoppers). */
export const COURIER_FAILURE_TTL_MS = 30_000
const CACHE_MAX = 2_000

/** A service of a calculated rate: `<rate id>~<service>`. Never holds `+` (profile join). */
const SERVICE_JOIN = '~'

export const courierRateId = (rateId: string, serviceId: string): string =>
  `${rateId}${SERVICE_JOIN}${encodeURIComponent(serviceId)}`

type Cached = { at: number; options: RateOption[] | null }
const cache = new Map<string, Cached>()

/**
 * The slice of ioredis this cache needs (core never depends on ioredis; the apps pass the
 * connection `@commerce/queue` already makes). With it, every server (the Next apps, api-rs)
 * shares one quote per parcel, so an order placed through any of them charges the price the
 * shopper or staff saw. Without it, or while Redis is unreachable, each process keeps its own.
 */
export type CourierQuoteRedis = {
  get(key: string): Promise<string | null>
  set(key: string, value: string, px: 'PX', ms: number): Promise<unknown>
}
let shared: CourierQuoteRedis | null = null

/** Called once by an app at start: share quotes through Redis (`courierquote:<key>`). */
export function shareCourierQuotes(redis: CourierQuoteRedis | null): void {
  shared = redis
}

const REDIS_PREFIX = 'courierquote:'

async function sharedGet(key: string): Promise<Cached | null> {
  if (!shared) return null
  try {
    const raw = await shared.get(REDIS_PREFIX + key)
    if (!raw) return null
    const v = JSON.parse(raw) as Cached
    return typeof v?.at === 'number' ? { at: v.at, options: v.options ?? null } : null
  } catch {
    return null
  }
}

async function sharedSet(key: string, value: Cached, ttlMs: number): Promise<void> {
  if (!shared) return
  try {
    await shared.set(REDIS_PREFIX + key, JSON.stringify(value), 'PX', ttlMs)
  } catch {
    // Redis down: the process cache below still answers.
  }
}

const keyOf = (storeId: string, q: CourierQuoteQuery) =>
  [
    storeId,
    q.appId,
    q.countryCode,
    q.postcode.replace(/\s+/g, '').toUpperCase(),
    q.weightGrams,
    q.valuePaise,
    q.dimensionsCm
      ? `${q.dimensionsCm.lengthCm}x${q.dimensionsCm.widthCm}x${q.dimensionsCm.heightCm}`
      : '',
  ].join('|')

/** Test hook: forget every cached quote. */
export function clearCourierQuoteCache(): void {
  cache.clear()
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('courier quote timed out')), ms)
  })
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}

/**
 * The courier's services for this parcel, from the cache when it was asked recently, else live
 * within `COURIER_QUOTE_TIMEOUT_MS`. Null when it has no price (failed, timed out, or none).
 */
export async function courierQuote(
  tx: StoreTx,
  quoting: CourierQuoting,
  query: CourierQuoteQuery,
  now: number = Date.now(),
): Promise<RateOption[] | null> {
  const key = keyOf(quoting.storeId, query)
  const hit = (await sharedGet(key)) ?? cache.get(key)
  const ttl = hit?.options ? COURIER_QUOTE_TTL_MS : COURIER_FAILURE_TTL_MS
  if (hit && now - hit.at < ttl) return hit.options
  let options: RateOption[] | null
  try {
    const answer = await withTimeout(quoting.quoter(tx, query), COURIER_QUOTE_TIMEOUT_MS)
    options = answer.filter((o) => Number.isFinite(o.pricePaise) && o.pricePaise > 0)
    if (options.length === 0) options = null
  } catch {
    options = null
  }
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(key, { at: now, options })
  await sharedSet(key, { at: now, options }, options ? COURIER_QUOTE_TTL_MS : COURIER_FAILURE_TTL_MS)
  return options
}

/** One fixed-price rate per courier service, the handling fee added. Pure. */
export function expandCourierRate(
  rate: ShippingZoneRateInput,
  options: readonly RateOption[],
): ShippingZoneRateInput[] {
  const appId = rate.courierAppId
  if (!appId) return [rate]
  const fee = Math.max(rate.handlingFeePaise ?? 0, 0)
  return options.map((o) => ({
    ...rate,
    id: courierRateId(rate.id, o.serviceId),
    name: o.serviceLabel,
    condition: 'none' as const,
    minValue: null,
    maxValue: null,
    pricePaise: o.pricePaise + fee,
    freeAbovePaise: null,
    codSurchargePaise: null,
    minTransitDays: o.minTransitDays,
    maxTransitDays: o.maxTransitDays,
    courierAppId: null,
    courier: {
      appId,
      serviceId: o.serviceId,
      serviceLabel: o.serviceLabel,
      carrier: o.carrier ?? null,
      courierCostPaise: o.pricePaise,
      handlingFeePaise: fee,
    },
  }))
}

const hasCourierRate = (z: ShippingZoneInput) => z.rates.some((r) => r.courierAppId)

/**
 * The profiles with every courier-calculated rate of a zone covering `to` priced live for its
 * part of the cart. Only abroad: in India the rate stays unpriced and the engine skips it.
 * `failed` says a calculated rate covered the address but no courier gave it a price; a cart
 * with no weight is never quoted (a guessed weight would be a wrong price). `parcels` holds
 * each part's parcel by profile id (box, packing, billed weight); the courier is asked on its
 * billed weight, as it will bill the booking (#2575).
 */
export async function priceCourierRates(
  tx: StoreTx,
  profiles: readonly ShippingProfileInput[],
  parts: readonly ProfileCartPart[],
  to: ShippingDestination,
  quoting: CourierQuoting | undefined,
  parcels?: ReadonlyMap<string, CourierParcel> | undefined,
): Promise<{ profiles: ShippingProfileInput[]; failed: boolean }> {
  const country = destinationCountry(to)
  if (!quoting || country === HOME_COUNTRY) return { profiles: [...profiles], failed: false }
  const general = profiles.find((p) => p.isDefault)
  // The part each profile prices, the way `quoteProfiles` matches them (unknown ids: General).
  const partOf = new Map<ShippingProfileInput, ProfileCartPart>()
  for (const part of parts) {
    const profile = profiles.find((p) => p.id === part.profileId) ?? general
    if (profile) partOf.set(profile, part)
  }
  let failed = false
  const priced = await Promise.all(
    profiles.map(async (profile) => {
      const part = partOf.get(profile)
      if (!part || !profile.zones.some(hasCourierRate)) return profile
      const parcel = courierParcelFor(part.measure.weightGrams, parcels?.get(part.profileId))
      const zones = await Promise.all(
        profile.zones.map(async (zone) => {
          if (!hasCourierRate(zone) || zoneScore(zone, to) === null) return zone
          const rates = await Promise.all(
            zone.rates.map(async (rate) => {
              if (!rate.courierAppId) return [rate]
              const options =
                part.measure.weightGrams > 0
                  ? await courierQuote(tx, quoting, {
                      appId: rate.courierAppId,
                      countryCode: country,
                      postcode: to.pincode.trim(),
                      weightGrams: parcel.weightGrams,
                      valuePaise: part.measure.valuePaise,
                      ...(parcel.dimensionsCm ? { dimensionsCm: parcel.dimensionsCm } : {}),
                    })
                  : null
              if (!options) {
                failed = true
                return [rate]
              }
              return expandCourierRate(rate, options)
            }),
          )
          return { ...zone, rates: rates.flat() }
        }),
      )
      return { ...profile, zones }
    }),
  )
  return { profiles: priced, failed }
}

/**
 * Booking options with the shopper's checkout pick filled in: booking with the app a
 * "Calculated by courier" rate was priced by, and no service picked, books the service the
 * shopper chose and paid for. A service the merchant picked always wins.
 */
export function withCourierPick<
  O extends {
    serviceId?: string | undefined
    serviceLabel?: string | undefined
    carrier?: string | undefined
  },
>(options: O, shipping: { courier?: OrderCourierPick | undefined } | null, providerId: string): O {
  const pick = shipping?.courier
  if (!pick || pick.appId !== providerId || options.serviceId) return options
  return {
    ...options,
    serviceId: pick.serviceId,
    // An empty name from the merchant's side still takes the pick's (refusal messages name it).
    serviceLabel: options.serviceLabel?.trim() || pick.serviceLabel,
    ...(pick.carrier && !options.carrier ? { carrier: pick.carrier } : {}),
  }
}
