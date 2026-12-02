import { parseShippingSettings, resolveShippingProviders, syncActualCharges } from '@commerce/core'
import { registriesForStore } from '@commerce/core/registries'
import { type Db, store, storesWithOrderPushCouriers, withStore } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import { eq } from 'drizzle-orm'

/**
 * How often the courier charge sweep runs. Each shipment is asked only in the run that lands in
 * the hour after 3 h, 27 h, 51 h ... from booking (`dueForChargeAsk`), so most runs ask nothing.
 */
export const COURIER_CHARGES_EVERY_MS = 60 * 60_000

/**
 * Repeat job: reads back what the courier billed for shipments booked without a charge
 * (core shipping/actual-charge.ts). Only couriers with `actualCharge` are asked (Shiprocket);
 * RapidShyp has no API for a booked shipment's charge. Stores come from the order push lookup
 * (Shiprocket or RapidShyp enabled), the couriers whose quote is not their bill. One store
 * failing is logged and skipped.
 */
export function createCourierChargeSync(
  db: Db,
  opts: { settingsSecret: string; now?: (() => Date) | undefined },
) {
  const run = async () => {
    const storeIds = await storesWithOrderPushCouriers(db)
    const totals = { asked: 0, recorded: 0, failed: 0 }
    for (const storeId of storeIds) {
      try {
        const providers = await withStore(db, storeId, async (tx) => {
          const [s] = await tx
            .select({ shipping: store.shipping })
            .from(store)
            .where(eq(store.id, storeId))
          const registries = await registriesForStore(tx, storeId)
          return resolveShippingProviders(
            registries.shipping,
            parseShippingSettings(s?.shipping),
            opts.settingsSecret,
          ).providers
        })
        const r = await syncActualCharges(db, storeId, providers, {
          now: opts.now?.(),
          runEveryMs: COURIER_CHARGES_EVERY_MS,
        })
        totals.asked += r.asked
        totals.recorded += r.recorded
        totals.failed += r.failed
      } catch (err) {
        logger.warn('courier charge sync failed', { storeId, error: err })
      }
    }
    if (totals.asked) logger.info('courier charges synced', { ...totals })
    return { stores: storeIds.length, ...totals }
  }
  return { run }
}
