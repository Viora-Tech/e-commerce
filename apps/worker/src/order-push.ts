import {
  activeShippingProviders,
  cancelPushedOrders,
  connectedShippingProviders,
  parseShippingSettings,
  pushCouriers,
  pushPendingOrders,
} from '@commerce/core'
import { registriesForStore } from '@commerce/core/registries'
import { type Db, store, storesWithOrderPushCouriers, withStore } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import { eq } from 'drizzle-orm'

/** How often new orders are sent. A merchant working from the courier's panel waits this long. */
export const PUSH_EVERY_MS = 5 * 60_000

/**
 * One repeat job walks every store with Shiprocket or RapidShyp enabled, one store at a time:
 * it takes back pending orders whose order was cancelled here, then sends new orders to the
 * couriers that still take them in advance (`pushPendingOrders`; Shiprocket only since 8 Dec
 * 2026, RapidShyp gets its order at booking time). RapidShyp stores stay in the walk so orders
 * pushed there before that are still taken back on a cancel. A store that fails is logged and
 * skipped; its orders are tried on the next tick.
 */
export function createOrderPusher(db: Db, opts: { settingsSecret: string }) {
  const run = async () => {
    const storeIds = await storesWithOrderPushCouriers(db)
    let pushed = 0
    let failed = 0
    for (const storeId of storeIds) {
      try {
        const r = await withStore(db, storeId, async (tx) => {
          const [s] = await tx
            .select({ shipping: store.shipping, name: store.name })
            .from(store)
            .where(eq(store.id, storeId))
          const settings = parseShippingSettings(s?.shipping)
          const registries = await registriesForStore(tx, storeId)
          // A switched off courier still takes its orders back, but gets no new ones.
          const { providers } = connectedShippingProviders(
            registries.shipping,
            settings,
            opts.settingsSecret,
          )
          // Cancelled here first, so a cancelled order is never left bookable there. Runs for
          // RapidShyp too, which still holds orders pushed before 8 Dec 2026.
          if (providers.some((p) => typeof p.cancelPushedOrder === 'function')) {
            await cancelPushedOrders({ storeId, tx }, providers)
          }
          const takers = activeShippingProviders(
            registries.shipping,
            settings,
            opts.settingsSecret,
          ).providers
          if (pushCouriers(takers).length === 0) return { pushed: 0, failed: 0 }
          return pushPendingOrders({ storeId, tx }, takers, settings, s?.name ?? '')
        })
        pushed += r.pushed
        failed += r.failed
      } catch (err) {
        logger.warn('order push failed', { storeId, error: err })
      }
    }
    return { stores: storeIds.length, pushed, failed }
  }
  return { run }
}
