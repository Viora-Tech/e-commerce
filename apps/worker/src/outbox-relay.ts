import { loadEnv } from '@commerce/config'
import {
  type AppEventQueue,
  type DomainRouteQueue,
  type InventoryRestockQueue,
  type MobilePushQueue,
  type NotificationQueue,
  type OutboxRelayDeps,
  type PushQueue,
  relayStoreOutbox,
} from '@commerce/core'
import type { AutomationTriggerQueue } from '@commerce/core/automations/server'
import type { InboxWhatsappQueue } from '@commerce/core/inbox/server'
import type { PixelOrderQueue } from '@commerce/core/pixels/server'
import { getRegistries } from '@commerce/core/registries'
import { type Db, storesWithUndispatchedOutboxEvents } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import {
  createAppJobQueue,
  type IORedis,
  KEEP_FINISHED,
  OUTBOX_RELAY_QUEUE,
  type OutboxRelayJob,
  Queue,
  Worker,
} from '@commerce/queue'
import { noteIndexNowRemoved } from './indexnow'
import { rustWorkerJobs } from './sweeps'

// The producer side (`OutboxRelayJob`, `nudgeOutboxRelay`) lives in
// @commerce/queue so any app, not just the worker, can nudge the relay after
// a commit; re-exported here so existing worker imports keep working.
export { nudgeOutboxRelay } from '@commerce/queue'
export type { OutboxRelayJob }

/** How often the sweep looks for undispatched rows across every store. */
export const RELAY_EVERY_MS = 5_000

/**
 * One repeat job walks every store with undispatched outbox rows and fans
 * each row out to its notification and app-hook consumers (see
 * `relayStoreOutbox`). One store failing (a bad row, a transient DB error) is
 * logged and skipped; the next tick tries again. Also accepts a one-off
 * `{ storeId }` job so an interactive admin action can nudge its own store's
 * rows out sooner than the next sweep, without waiting on every other store.
 *
 * `catalog.products_changed` rows become app jobs (the Meilisearch app's index sync) on the
 * relay's own `{apps}-jobs` producer.
 *
 * Pattern from Trigger.dev's event log and Temporal's workflow history
 * (credited in `outbox/write.ts`): a durable poll-and-fan-out relay, not a
 * message broker.
 */
export function createOutboxRelay(
  connection: IORedis,
  db: Db,
  opts: {
    notifications: NotificationQueue
    appEvents?: AppEventQueue | undefined
    inventoryRestock?: InventoryRestockQueue | undefined
    domainRoutes?: DomainRouteQueue | undefined
    automationTriggers?: AutomationTriggerQueue | undefined
    pixelOrders?: PixelOrderQueue | undefined
    push?: PushQueue | undefined
    mobilePush?: MobilePushQueue | undefined
    inboxWhatsapp?: InboxWhatsappQueue | undefined
  },
) {
  const appJobs = createAppJobQueue(connection)
  const deps: OutboxRelayDeps = {
    db,
    plugins: getRegistries(),
    notifications: opts.notifications,
    appEvents: opts.appEvents,
    inventoryRestock: opts.inventoryRestock,
    domainRoutes: opts.domainRoutes,
    automationTriggers: opts.automationTriggers,
    pixelOrders: opts.pixelOrders,
    push: opts.push,
    mobilePush: opts.mobilePush,
    inboxWhatsapp: opts.inboxWhatsapp,
    appJobs,
    indexNowRemoved: (storeId, paths) => noteIndexNowRemoved(connection, storeId, paths),
    salesStoreId: loadEnv(process.env).PLATFORM_SALES_STORE_ID,
    log: (message) => logger.info(message, { area: 'outbox' }),
  }
  const relay = async (storeIds: readonly string[]) => {
    let dispatched = 0
    let failed = 0
    for (const storeId of storeIds) {
      try {
        const r = await relayStoreOutbox(deps, storeId)
        dispatched += r.dispatched
        failed += r.failed
      } catch (err) {
        logger.warn('outbox relay failed', { storeId, error: err })
      }
    }
    if (dispatched || failed) logger.info('outbox relayed', { dispatched, failed })
    return { stores: storeIds.length, dispatched, failed }
  }
  // worker-rs takes the queue over when RUST_WORKER_JOBS names `outbox-relay`. It leaves the
  // platform's sales store alone (its paid plan orders mark bills paid, grant invites and add AI
  // credits: TS only), so that one store is relayed here on the relay's own clock instead.
  const rustOwned = rustWorkerJobs(process.env.RUST_WORKER_JOBS).has('outbox-relay')
  const queue = new Queue<OutboxRelayJob>(OUTBOX_RELAY_QUEUE, { connection })
  const worker = new Worker<OutboxRelayJob>(
    OUTBOX_RELAY_QUEUE,
    async (job) =>
      relay(job.data.storeId ? [job.data.storeId] : await storesWithUndispatchedOutboxEvents(db)),
    { connection, autorun: !rustOwned, ...KEEP_FINISHED },
  )
  const sales = deps.salesStoreId
  const salesRelay = rustOwned && sales ? salesStoreRelay(() => relay([sales])) : null
  return { queue, worker, appJobs, stopSalesRelay: () => salesRelay?.stop() }
}

/**
 * The sales store's own relay while worker-rs has the queue: one pass every `RELAY_EVERY_MS`, never
 * two at once (a slow pass makes the next tick skip). Exported for tests.
 */
export function salesStoreRelay(pass: () => Promise<unknown>, everyMs = RELAY_EVERY_MS) {
  let running = false
  const timer = setInterval(() => {
    if (running) return
    running = true
    pass()
      .catch((err: unknown) => logger.warn('sales store outbox relay failed', { error: err }))
      .finally(() => {
        running = false
      })
  }, everyMs)
  timer.unref?.()
  return { stop: () => clearInterval(timer) }
}
