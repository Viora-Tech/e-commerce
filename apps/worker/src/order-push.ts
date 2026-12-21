import {
  activeShippingProviders,
  cancelPushedOrders,
  cancelSavedOrders,
  connectedShippingProviders,
  parseShippingSettings,
  pushCouriers,
  pushPendingOrders,
} from '@commerce/core'
import { registriesForStore } from '@commerce/core/registries'
import {
  type Db,
  type StoreTx,
  store,
  storesWithOrderPushCouriers,
  storesWithSavedOrdersToCancel,
  withStore,
} from '@commerce/db'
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
 *
 * It also takes back orders a courier saved during a booking that was never paid (ShipGlobal with
 * an empty wallet, `cancelSavedOrders`) once the order is cancelled here. Only stores that have
 * such an order are visited.
 */
export function createOrderPusher(db: Db, opts: { settingsSecret: string }) {
  /** The store's couriers with working credentials, switched off ones too. */
  const couriersOf = async (tx: StoreTx, storeId: string) => {
    const [s] = await tx
      .select({ shipping: store.shipping, name: store.name })
      .from(store)
      .where(eq(store.id, storeId))
    const settings = parseShippingSettings(s?.shipping)
    const { shipping } = await registriesForStore(tx, storeId)
    return {
      name: s?.name ?? '',
      settings,
      connected: connectedShippingProviders(shipping, settings, opts.settingsSecret).providers,
      active: activeShippingProviders(shipping, settings, opts.settingsSecret).providers,
    }
  }

  const takeBackSavedOrders = async () => {
    for (const storeId of await storesWithSavedOrdersToCancel(db)) {
      try {
        await withStore(db, storeId, async (tx) =>
          cancelSavedOrders({ storeId, tx }, (await couriersOf(tx, storeId)).connected),
        )
      } catch (err) {
        logger.warn('taking back saved courier orders failed', { storeId, error: err })
      }
    }
  }

  const run = async () => {
    const storeIds = await storesWithOrderPushCouriers(db)
    let pushed = 0
    let failed = 0
    for (const storeId of storeIds) {
      try {
        const r = await withStore(db, storeId, async (tx) => {
          // A switched off courier still takes its orders back, but gets no new ones.
          const { connected, active, settings, name } = await couriersOf(tx, storeId)
          // Cancelled here first, so a cancelled order is never left bookable there. Runs for
          // RapidShyp too, which still holds orders pushed before 8 Dec 2026.
          if (connected.some((p) => typeof p.cancelPushedOrder === 'function')) {
            await cancelPushedOrders({ storeId, tx }, connected)
          }
          if (pushCouriers(active).length === 0) return { pushed: 0, failed: 0 }
          return pushPendingOrders({ storeId, tx }, active, settings, name)
        })
        pushed += r.pushed
        failed += r.failed
      } catch (err) {
        logger.warn('order push failed', { storeId, error: err })
      }
    }
    await takeBackSavedOrders()
    return { stores: storeIds.length, pushed, failed }
  }
  return { run }
}
