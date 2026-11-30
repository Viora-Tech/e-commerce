import type { OrderCourierPick } from '@commerce/db'
import { z } from 'zod'
import type { LocalOptionInfo } from './local-options'
import type { ShippingOptionPart } from './profiles'

/**
 * Shipping rates: which zone an address falls in and what each of its rates
 * costs for a cart. Pure (no database, no clock), so the checkout preview, the
 * order transaction, the admin preview and the tests all run the same code.
 *
 * The model follows Saleor's shipping zones and methods (BSD-3): a zone is a
 * set of regions plus include/exclude postal rules, a method is price or
 * weight based between bounds. Offering several named options per zone that
 * the shopper picks from follows Medusa's shipping options (MIT). No code was
 * copied from either; the rules below are ours, India first (states and
 * six-digit PIN codes).
 */

export type PincodeRule = { pattern: string; mode: 'include' | 'exclude' }
export type ShippingRateCondition = 'none' | 'order_value' | 'weight'

export type ShippingZoneRateInput = {
  id: string
  name: string
  condition: ShippingRateCondition
  /** Paise for `order_value`, grams for `weight`. Inclusive. */
  minValue: number | null
  /** Exclusive, so neighbouring bands meet without a gap. Null means no upper bound. */
  maxValue: number | null
  pricePaise: number
  /** Free from this order value (after discounts) up. */
  freeAbovePaise: number | null
  /** Replaces the store's COD fee when set; null keeps the store's. */
  codSurchargePaise: number | null
  minTransitDays: number | null
  maxTransitDays: number | null
  position: number
  /**
   * "Calculated by courier": the courier app that prices this rate live (`courier-calculated.ts`
   * turns it into one fixed-price rate per service before this engine runs). One left
   * unpriced here is never offered: no courier answer is never ₹0.
   */
  courierAppId?: string | null | undefined
  /** Added to each courier price of a calculated rate. */
  handlingFeePaise?: number | null | undefined
  /** On a rate priced from a courier's answer: the service the shopper picks. */
  courier?: OrderCourierPick | undefined
}

export type ShippingZoneInput = {
  id: string
  name: string
  /**
   * ISO 3166-1 countries the zone ships to; `*` is "Rest of world" (every country no other
   * zone names). Left out or empty means `['IN']`, the zone as it was before country zones.
   * The states and PIN code rules below only narrow the India part.
   */
  countryCodes?: readonly string[] | undefined
  stateCodes: readonly string[]
  pincodeRules: readonly PincodeRule[]
  position: number
  rates: readonly ShippingZoneRateInput[]
}

export type ShippingDestination = {
  stateCode: string | null | undefined
  /** A PIN code in India; the postcode as typed elsewhere (not matched by any rule). */
  pincode: string
  /** ISO 3166-1 country; left out or blank means India. */
  countryCode?: string | null | undefined
}

/** A zone's "Rest of world" entry: every country no other zone names. */
export const REST_OF_WORLD = '*'
export const HOME_COUNTRY = 'IN'

/**
 * Zones cut down to the countries the store sells to (its enabled markets): a country outside
 * every enabled market is never priced, so checkout cannot take an order there even when an
 * old zone still names it (#2460: an imported "International" zone sold to Australia while
 * Markets listed only India). "Rest of world" becomes the market countries. `selling` null
 * means the store has no markets yet and every zone is kept as it is.
 */
export function zonesForMarkets<Z extends { countryCodes: readonly string[] }>(
  zones: readonly Z[],
  selling: ReadonlySet<string> | null,
): Z[] {
  if (!selling) return [...zones]
  return zones.flatMap((z) => {
    const codes = z.countryCodes.includes(REST_OF_WORLD)
      ? [...selling]
      : z.countryCodes.filter((c) => selling.has(c.trim().toUpperCase()))
    return codes.length > 0 ? [{ ...z, countryCodes: codes }] : []
  })
}

/** The zone's countries, `['IN']` when it names none (zones made before country zones). */
export const zoneCountries = (zone: Pick<ShippingZoneInput, 'countryCodes'>): readonly string[] =>
  zone.countryCodes && zone.countryCodes.length > 0 ? zone.countryCodes : [HOME_COUNTRY]

/** The destination's country, upper-cased; India when none was given. */
export const destinationCountry = (to: Pick<ShippingDestination, 'countryCode'>): string =>
  to.countryCode?.trim().toUpperCase() || HOME_COUNTRY

/** Whether the zone ships to India at all (states and PIN rules apply only then). */
export const zoneCoversIndia = (zone: Pick<ShippingZoneInput, 'countryCodes'>): boolean =>
  zoneCountries(zone).includes(HOME_COUNTRY)

export type ShippingCartMeasure = {
  /** Goods after discounts, before the payment fee and shipping. */
  valuePaise: number
  /** Sum of variant weight × quantity; variants without a weight count as 0. */
  weightGrams: number
}

export type ShippingRateOption = {
  rateId: string
  name: string
  zoneId: string
  zoneName: string
  /** What the rate lists at, before a threshold makes it free. */
  listPricePaise: number
  pricePaise: number
  codSurchargePaise: number | null
  minTransitDays: number | null
  maxTransitDays: number | null
  /** A cart from several shipping profiles: the rate each profile's products ship at (`profiles.ts`). */
  parts?: ShippingOptionPart[] | undefined
  /** Local delivery or pickup in store at a location (`local-options.ts`); no rate row. */
  local?: LocalOptionInfo | undefined
  /** A "Calculated by courier" rate: the courier service and its live price. */
  courier?: OrderCourierPick | undefined
}

/** A rule pattern: six digits, or 1 to 5 digits followed by `*`. */
const PATTERN_RE = /^(?:[1-9]\d{5}|[1-9]\d{0,4}\*)$/

export const isPincodePattern = (p: string): boolean => PATTERN_RE.test(p)

export function pincodeMatches(pattern: string, pincode: string): boolean {
  if (pattern.endsWith('*')) return pincode.startsWith(pattern.slice(0, -1))
  return pincode === pattern
}

/**
 * How specific a match is: an exact PIN code beats a prefix, a longer prefix
 * beats a shorter one, any PIN code rule beats a state, a state beats a zone
 * that covers everywhere.
 */
function ruleScore(pattern: string): number {
  return pattern.endsWith('*') ? 10 + pattern.length - 1 : 20
}

/**
 * Specificity of `zone` for `to`, or null when the zone does not cover it.
 *
 * In India (every zone before country zones): an exclude rule always wins inside its zone:
 * `560*` included and `560100` excluded ships to every 560 code but that one. A zone with no
 * states and no include rules is the rest of India (0). A "Rest of world" zone that does not
 * name India still covers it, below every Indian zone (-1).
 *
 * Abroad: a zone naming the country scores 1, a "Rest of world" zone 0. States and PIN code
 * rules never apply outside India.
 */
export function zoneScore(
  zone: Pick<ShippingZoneInput, 'stateCodes' | 'pincodeRules' | 'countryCodes'>,
  to: ShippingDestination,
): number | null {
  const countries = zoneCountries(zone)
  const country = destinationCountry(to)
  const restOfWorld = countries.includes(REST_OF_WORLD)
  if (country !== HOME_COUNTRY) {
    if (countries.includes(country)) return 1
    return restOfWorld ? 0 : null
  }
  if (!countries.includes(HOME_COUNTRY)) return restOfWorld ? -1 : null
  // One spelling of the PIN code (`560 100`, `560-100`) for every rule (security audit
  // 2026-09-28 branch, ported 2026-10-06: a space dodged an exclude rule).
  const pin = to.pincode.replace(/[\s-]/g, '')
  if (zone.pincodeRules.some((r) => r.mode === 'exclude' && pincodeMatches(r.pattern, pin))) {
    return null
  }
  const includes = zone.pincodeRules.filter((r) => r.mode === 'include')
  const best = includes
    .filter((r) => pincodeMatches(r.pattern, pin))
    .reduce<number | null>((acc, r) => Math.max(acc ?? 0, ruleScore(r.pattern)), null)
  if (best !== null) return best
  const state = to.stateCode?.trim().toUpperCase()
  if (state && zone.stateCodes.includes(state)) return 1
  if (zone.stateCodes.length === 0 && includes.length === 0) return 0
  return null
}

/** The one zone an address ships under: the most specific, then the first in the list. */
export function pickZone<Z extends ShippingZoneInput>(
  zones: readonly Z[],
  to: ShippingDestination,
): Z | null {
  let picked: { zone: Z; score: number } | null = null
  for (const zone of [...zones].sort((a, b) => a.position - b.position)) {
    const score = zoneScore(zone, to)
    if (score === null) continue
    if (!picked || score > picked.score) picked = { zone, score }
  }
  return picked?.zone ?? null
}

function inBand(rate: ShippingZoneRateInput, cart: ShippingCartMeasure): boolean {
  if (rate.condition === 'none') return true
  const v = rate.condition === 'weight' ? cart.weightGrams : cart.valuePaise
  if (rate.minValue !== null && v < rate.minValue) return false
  if (rate.maxValue !== null && v >= rate.maxValue) return false
  return true
}

/** The price of one rate for this cart; null when the cart is outside its band. */
export function priceRate(rate: ShippingZoneRateInput, cart: ShippingCartMeasure): number | null {
  if (!inBand(rate, cart)) return null
  if (rate.freeAbovePaise !== null && cart.valuePaise >= rate.freeAbovePaise) return 0
  return rate.pricePaise
}

/** Every rate of `zone` the cart qualifies for, cheapest first. */
export function ratesForZone(
  zone: ShippingZoneInput,
  cart: ShippingCartMeasure,
): ShippingRateOption[] {
  const options: (ShippingRateOption & { position: number })[] = []
  for (const rate of zone.rates) {
    // A courier-calculated rate nobody priced (no address abroad, courier down): not offered.
    if (rate.courierAppId) continue
    const price = priceRate(rate, cart)
    if (price === null) continue
    options.push({
      rateId: rate.id,
      name: rate.name,
      zoneId: zone.id,
      zoneName: zone.name,
      listPricePaise: rate.pricePaise,
      pricePaise: price,
      codSurchargePaise: rate.codSurchargePaise,
      minTransitDays: rate.minTransitDays,
      maxTransitDays: rate.maxTransitDays,
      position: rate.position,
      ...(rate.courier ? { courier: rate.courier } : {}),
    })
  }
  return options
    .sort((a, b) => a.pricePaise - b.pricePaise || a.position - b.position)
    .map(({ position: _, ...o }) => o)
}

export type ShippingQuote =
  /** The store has no zones: shipping is free, as it was before rates existed. */
  | { kind: 'not_configured' }
  /**
   * Zones exist but none covers this address, or no rate fits this cart. `courierUnavailable`:
   * a courier-calculated rate covered it but the courier gave no price (down, too slow, or no
   * service there), so checkout says shipping is not available rather than "we do not ship".
   */
  | { kind: 'no_rates'; courierUnavailable?: boolean | undefined }
  | { kind: 'rates'; options: ShippingRateOption[] }

/**
 * The rates for this address and cart: the most specific zone that covers it and has a rate for
 * the cart. A zone with no rates (or none for this cart) falls through to the next zone that
 * covers the address, so an empty zone left behind by an import never blocks checkout
 * (Waimers, 2026-10-21: two empty "All India" zones listing every state outranked the
 * everywhere zone that held the only rate).
 */
export function quoteShipping(
  zones: readonly ShippingZoneInput[],
  to: ShippingDestination,
  cart: ShippingCartMeasure,
): ShippingQuote {
  if (zones.length === 0) return { kind: 'not_configured' }
  const covering = zones
    .map((zone) => ({ zone, score: zoneScore(zone, to) }))
    .filter((c): c is { zone: ShippingZoneInput; score: number } => c.score !== null)
    .sort((a, b) => b.score - a.score || a.zone.position - b.zone.position)
  for (const { zone } of covering) {
    const options = ratesForZone(zone, cart)
    if (options.length) return { kind: 'rates', options }
  }
  return { kind: 'no_rates' }
}

/**
 * The order value from which shipping is free wherever the parcel goes, for
 * the cart's "Add ₹X for free shipping" line. Only a promise that holds for
 * every address in India counts: each zone needs a rate with no weight condition that
 * turns free, and the answer is the highest of those zones' thresholds. Null
 * when any zone has none (the cart then says shipping is worked out at checkout).
 */
export function freeShippingThreshold(zones: readonly ShippingZoneInput[]): number | null {
  // The cart line speaks to shoppers in India: zones abroad (country zones) do not count.
  const domestic = zones.filter(zoneCoversIndia)
  if (domestic.length === 0) return null
  let threshold = 0
  for (const zone of domestic) {
    const free = zone.rates
      .filter((r) => r.condition !== 'weight' && r.freeAbovePaise !== null)
      .map((r) => r.freeAbovePaise as number)
    if (free.length === 0) return null
    threshold = Math.max(threshold, Math.min(...free))
  }
  return threshold
}

const paise = z.number().int().min(0).max(100_000_000)

export const PincodeRuleSchema = z.object({
  pattern: z
    .string()
    .trim()
    .refine(isPincodePattern, 'PIN code rules are six digits (560001) or a prefix and * (560*)'),
  mode: z.enum(['include', 'exclude']),
})

export const ShippingRateWriteSchema = z
  .object({
    /** Present when editing an existing rate; omitted for a new one. */
    id: z.uuid().optional(),
    name: z.string().trim().min(1, 'Give the rate a name').max(80),
    condition: z.enum(['none', 'order_value', 'weight']).default('none'),
    minValue: z.number().int().min(0).max(100_000_000).nullable().default(null),
    maxValue: z.number().int().min(0).max(100_000_000).nullable().default(null),
    pricePaise: paise,
    freeAbovePaise: paise.nullable().default(null),
    codSurchargePaise: paise.nullable().default(null),
    minTransitDays: z.number().int().min(0).max(60).nullable().default(null),
    maxTransitDays: z.number().int().min(0).max(60).nullable().default(null),
    /** "Calculated by courier": the courier app id (`shipglobal`); null is a fixed price. */
    courierAppId: z
      .string()
      .trim()
      .regex(/^[a-z0-9-]{2,40}$/)
      .nullable()
      .optional(),
    handlingFeePaise: paise.nullable().optional(),
  })
  .refine((r) => r.minValue === null || r.maxValue === null || r.minValue < r.maxValue, {
    message: 'The upper bound must be above the lower bound',
    path: ['maxValue'],
  })
  .refine(
    (r) =>
      r.minTransitDays === null ||
      r.maxTransitDays === null ||
      r.minTransitDays <= r.maxTransitDays,
    { message: 'Maximum days must be at least the minimum', path: ['maxTransitDays'] },
  )
export type ShippingRateWrite = z.infer<typeof ShippingRateWriteSchema>

export const ShippingZoneWriteSchema = z.object({
  name: z.string().trim().min(1, 'Give the zone a name').max(80),
  /** The shipping profile a new zone belongs to; omitted means General. Ignored on update. */
  profileId: z.uuid().nullable().optional(),
  /** `['IN']` is the zone as it always was; other ISO codes and `*` (Rest of world) ship abroad. */
  countryCodes: z
    .array(
      z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^(?:[A-Z]{2}|\*)$/),
    )
    .min(1, 'Pick at least one country')
    .max(250)
    .default([HOME_COUNTRY]),
  stateCodes: z
    .array(
      z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z]{2}$/),
    )
    .max(40)
    .default([]),
  pincodeRules: z.array(PincodeRuleSchema).max(500).default([]),
  rates: z.array(ShippingRateWriteSchema).max(50).default([]),
})
export type ShippingZoneWrite = z.infer<typeof ShippingZoneWriteSchema>
