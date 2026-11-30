/** SOURCE OF TRUTH: the automatic shipping zone of a market — WHAT: when a market is created, turned on or given countries and a courier app that ships abroad is connected, its countries no priced zone covers go into a zone named after the market with a "Calculated by courier" rate / WHY: a market country without a zone silently drops out of checkout; with a courier connected, the courier can price it */
import { market, type StoreTx, shippingRate, shippingZone } from '@commerce/db'
import { eq } from 'drizzle-orm'
import { HOME_COUNTRY } from '../shipping/rates'
import { createShippingZone } from '../shipping/rates-service'
import { loadMarketShippingCoverage } from './shipping-coverage'

/** A zone the plan may reuse: one named after the market that a courier already prices. */
export type CourierZoneCandidate = {
  id: string
  name: string
  countryCodes: readonly string[]
  courierAppIds: readonly string[]
}

export type CourierZonePlan =
  | { kind: 'nothing' }
  | { kind: 'add'; zoneId: string; countryCodes: string[]; added: string[] }
  | { kind: 'create'; name: string; countryCodes: string[]; courierAppId: string }

/**
 * What to write, pure. Nothing for a market that is off, the primary market, no courier, or
 * no uncovered country abroad. Otherwise the uncovered countries go into the market's own
 * courier zone (same name, already priced by this courier), else a new zone. Another zone's
 * countries and every zone's rates are never touched.
 */
export function planCourierZone(input: {
  market: { name: string; enabled: boolean; isPrimary: boolean }
  uncovered: readonly string[]
  courierAppId: string | null
  zones: readonly CourierZoneCandidate[]
}): CourierZonePlan {
  const { market: m, courierAppId } = input
  const abroad = [...new Set(input.uncovered)].filter((c) => c !== HOME_COUNTRY).sort()
  if (!m.enabled || m.isPrimary || !courierAppId || abroad.length === 0) return { kind: 'nothing' }
  const name = m.name.trim()
  const own = input.zones.find(
    (z) => z.name.trim() === name && z.courierAppIds.includes(courierAppId),
  )
  if (own) {
    const added = abroad.filter((c) => !own.countryCodes.includes(c))
    if (added.length === 0) return { kind: 'nothing' }
    return { kind: 'add', zoneId: own.id, countryCodes: [...own.countryCodes, ...added], added }
  }
  return { kind: 'create', name, countryCodes: abroad, courierAppId }
}

/**
 * Apply the plan for one market under RLS. `courier` is the first connected courier app that
 * ships abroad (`internationalCouriers`); null writes nothing (the Market page's Shipping
 * card keeps warning). Returns the countries now covered by the courier zone.
 */
export async function ensureMarketCourierZone(
  tx: StoreTx,
  storeId: string,
  marketId: string,
  courier: { id: string; label: string } | null,
): Promise<{ countries: string[] }> {
  if (!courier) return { countries: [] }
  const [m] = await tx
    .select({ name: market.name, enabled: market.enabled, isPrimary: market.isPrimary })
    .from(market)
    .where(eq(market.id, marketId))
  if (!m) return { countries: [] }
  const coverage = await loadMarketShippingCoverage(tx, [])
  const uncovered = coverage.find((c) => c.marketId === marketId)?.uncovered ?? []
  const [zones, rates] = await Promise.all([
    tx
      .select({
        id: shippingZone.id,
        name: shippingZone.name,
        countryCodes: shippingZone.countryCodes,
      })
      .from(shippingZone),
    tx
      .select({ zoneId: shippingRate.zoneId, courierAppId: shippingRate.courierAppId })
      .from(shippingRate),
  ])
  const plan = planCourierZone({
    market: m,
    uncovered,
    courierAppId: courier.id,
    zones: zones.map((z) => ({
      ...z,
      courierAppIds: rates.flatMap((r) =>
        r.zoneId === z.id && r.courierAppId ? [r.courierAppId] : [],
      ),
    })),
  })
  if (plan.kind === 'add') {
    await tx
      .update(shippingZone)
      .set({ countryCodes: plan.countryCodes, updatedAt: new Date() })
      .where(eq(shippingZone.id, plan.zoneId))
    return { countries: plan.added }
  }
  if (plan.kind === 'create') {
    await createShippingZone(tx, storeId, {
      name: plan.name,
      countryCodes: plan.countryCodes,
      stateCodes: [],
      pincodeRules: [],
      rates: [
        {
          name: courier.label,
          condition: 'none',
          minValue: null,
          maxValue: null,
          pricePaise: 0,
          freeAbovePaise: null,
          codSurchargePaise: null,
          minTransitDays: null,
          maxTransitDays: null,
          courierAppId: plan.courierAppId,
          handlingFeePaise: null,
        },
      ],
    })
    return { countries: plan.countryCodes }
  }
  return { countries: [] }
}
