/** SOURCE OF TRUTH: Markets and shipping in the API — WHAT: the connected courier apps that ship abroad, and the market's automatic "Calculated by courier" zone after a market change / WHY: routers must not read tables or registries themselves */
import { activeCourierIds, ensureMarketCourierZone, internationalCouriers } from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { storeRegistries } from './apps.service'
import { loadShippingSettings } from './shipping.service'

/** Connected courier apps that ship abroad, in the merchant's order: a calculated rate's choices. */
export async function abroadCouriers(
  tx: StoreTx,
  storeId: string,
): Promise<{ id: string; label: string }[]> {
  const [{ shipping }, settings] = await Promise.all([
    storeRegistries(tx, storeId),
    loadShippingSettings(tx, storeId),
  ])
  return internationalCouriers(shipping, activeCourierIds(settings))
    .filter((c) => c.international)
    .map(({ id, label }) => ({ id, label }))
}

/**
 * After a market is created, turned on or given countries: its uncovered countries go into a
 * zone named after it with a "Calculated by courier" rate, when a courier app that ships abroad
 * is connected (`ensureMarketCourierZone`). Without one nothing is written.
 */
export async function syncMarketCourierZone(
  tx: StoreTx,
  storeId: string,
  marketId: string,
): Promise<void> {
  const [courier] = await abroadCouriers(tx, storeId)
  await ensureMarketCourierZone(tx, storeId, marketId, courier ?? null)
}
