/** SOURCE OF TRUTH: marketShippingCoverage, loadMarketShippingCoverage, internationalCouriers
 * WHAT:  Which of a market's countries checkout can charge shipping to: a shipping zone with at
 *        least one rate names the country, or is "Rest of world". The rest have no shipping, and
 *        checkout leaves them out of its Country picker (`storeCheckoutCountries`), so shoppers
 *        there can't check out. Also names the connected courier app that ships abroad, if any.
 * WHY:   A merchant who adds a US market but no zone got an India-only checkout with no warning
 *        (owner, 1 Dec 2026). The Market page and the Markets list warn from this.
 *        Nothing is written here: zones are never made, changed or removed for a market. An
 *        automatic zone would need a rate that asks the courier for its live price, and
 *        `shipping_rate` has only fixed prices (checkout's live courier prices, the Delivery
 *        options app, are India PIN codes only), so a zone made for the market would show the
 *        country at checkout with no way to price it.
 * WHERE: `markets.shippingCoverage` (api), the Market page's Shipping card, the Markets list.
 */
import { market, marketRegion, type StoreTx, shippingRate, shippingZone } from '@commerce/db'
import type { ShippingCapability } from '@commerce/shipping'
import { asc, count } from 'drizzle-orm'
import { HOME_COUNTRY, REST_OF_WORLD } from '../shipping/rates'

/** A zone as coverage reads it: where it ships and how many rates it has. */
export type CoverageZone = { name: string; countryCodes: readonly string[]; rateCount: number }

/** A connected courier app and whether it carries parcels abroad. */
export type CoverageCourier = { id: string; label: string; international: boolean }

/** A market and its countries, as coverage reads it. */
export type CoverageMarket = { id: string; countries: readonly string[] }

/** One market's shipping, for the admin. */
export type MarketShippingCoverage = {
  marketId: string
  /** Countries a zone with a rate ships to, A to Z. */
  covered: string[]
  /** Countries no zone with a rate ships to: shoppers there can't check out. */
  uncovered: string[]
  /** The zones that price the covered countries, in the merchant's zone order. */
  zoneNames: string[]
  /** The first connected courier app that ships abroad; null when none is connected. */
  courier: { id: string; label: string } | null
}

/**
 * Each market's covered and uncovered countries. A zone with no rate covers nothing (checkout
 * has no price to charge). "Rest of world" covers every country no other zone names, and every
 * zone with a rate covers India when it names no country (zones written before Markets).
 */
export function marketShippingCoverage(
  markets: readonly CoverageMarket[],
  zones: readonly CoverageZone[],
  couriers: readonly CoverageCourier[],
): MarketShippingCoverage[] {
  const priced = zones.filter((z) => z.rateCount > 0)
  const named = (z: CoverageZone) => (z.countryCodes.length ? z.countryCodes : [HOME_COUNTRY])
  const intl = couriers.find((c) => c.international)
  const courier = intl ? { id: intl.id, label: intl.label } : null
  return markets.map((m) => {
    const covered: string[] = []
    const uncovered: string[] = []
    const zoneNames = new Set<string>()
    for (const code of [...new Set(m.countries)].sort()) {
      const by = priced.filter((z) => named(z).includes(code) || named(z).includes(REST_OF_WORLD))
      if (by.length === 0) {
        uncovered.push(code)
        continue
      }
      covered.push(code)
      for (const z of by) zoneNames.add(z.name)
    }
    const ordered = priced.map((z) => z.name).filter((n) => zoneNames.has(n))
    return { marketId: m.id, covered, uncovered, zoneNames: [...new Set(ordered)], courier }
  })
}

/** The store's enabled courier apps, in preference order, with whether each ships abroad. */
export function internationalCouriers(
  registry: {
    get(id: string): { label: string; capabilities: readonly ShippingCapability[] } | undefined
  },
  enabled: readonly string[],
): CoverageCourier[] {
  return enabled.flatMap((id) => {
    const factory = registry.get(id)
    if (!factory) return []
    return [
      { id, label: factory.label, international: factory.capabilities.includes('international') },
    ]
  })
}

/** Every market's shipping coverage, read under RLS. Reads only. */
export async function loadMarketShippingCoverage(
  tx: StoreTx,
  couriers: readonly CoverageCourier[],
): Promise<MarketShippingCoverage[]> {
  const [markets, regions, zones, rates] = await Promise.all([
    tx.select({ id: market.id }).from(market),
    tx
      .select({ marketId: marketRegion.marketId, code: marketRegion.countryCode })
      .from(marketRegion),
    tx
      .select({
        id: shippingZone.id,
        name: shippingZone.name,
        countryCodes: shippingZone.countryCodes,
      })
      .from(shippingZone)
      .orderBy(asc(shippingZone.position), asc(shippingZone.id)),
    tx
      .select({ zoneId: shippingRate.zoneId, n: count() })
      .from(shippingRate)
      .groupBy(shippingRate.zoneId),
  ])
  const rateCount = new Map(rates.map((r) => [r.zoneId, Number(r.n)]))
  return marketShippingCoverage(
    markets.map((m) => ({
      id: m.id,
      countries: regions.filter((r) => r.marketId === m.id).map((r) => r.code),
    })),
    zones.map((z) => ({ ...z, rateCount: rateCount.get(z.id) ?? 0 })),
    couriers,
  )
}
