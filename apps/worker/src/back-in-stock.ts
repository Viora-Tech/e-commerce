import { storefrontOriginFor, storeNotificationChannels } from '@commerce/core'
import { registriesForStore } from '@commerce/core/registries'
import { type Db, product, store, variant, withStore } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import {
  alertMessageData,
  availableStockFor,
  BACK_IN_STOCK_QUEUE,
  loadPlatformQuota,
  loadStoreSettings,
  type RestockJob,
  sendRestockAlerts,
} from '@commerce/plugin-back-in-stock'
import {
  fairProcessor,
  type IORedis,
  KEEP_FINISHED,
  QUEUE_LIMITS,
  Queue,
  Worker,
} from '@commerce/queue'
import { eq } from 'drizzle-orm'
import { rustWorkerJobs } from './sweeps'

type BackInStockOpts = {
  settingsSecret: string
  storefrontUrl: string | null
}

/**
 * One job per `inventory.restocked` outbox row (see `apps/worker/src/outbox-relay.ts`,
 * which posts here via `inventoryRestock`). Sends exactly one alert per
 * confirmed signup on the restocked variant, throttled and metered; a store
 * over its free quota is skipped and picked up again by the next restock (or
 * a manual retry from the admin), never charged, since pay-as-you-go billing
 * does not exist yet.
 */
export function createBackInStockWorker(connection: IORedis, db: Db, opts: BackInStockOpts) {
  const queue = new Queue<RestockJob>(BACK_IN_STOCK_QUEUE, { connection })
  const quota = loadPlatformQuota(process.env)
  const worker = new Worker<RestockJob>(
    BACK_IN_STOCK_QUEUE,
    fairProcessor(connection, BACK_IN_STOCK_QUEUE, QUEUE_LIMITS.backInStock, async (job) => {
      const { storeId, variantId } = job.data
      const [settings, all, origin] = await withStore(db, storeId, async (tx) => {
        const registries = await registriesForStore(tx, storeId)
        return [
          await loadStoreSettings(tx, storeId),
          await storeNotificationChannels(tx, storeId, {
            registry: registries.notifications,
            settingsSecret: opts.settingsSecret,
            // Alerts go out after this transaction closes: the look loads in its own (#1910).
            inStore: (fn) => withStore(db, storeId, fn),
          }),
          // Alert links open on the store's own domain; the platform URL is the fallback.
          opts.storefrontUrl ? await storefrontOriginFor(tx, storeId, opts.storefrontUrl) : null,
        ] as const
      })
      const channels = all.filter(
        (c) =>
          (c.requires === 'email' && settings.emailEnabled) ||
          (c.requires === 'phone' && settings.whatsappEnabled),
      )
      if (channels.length === 0)
        return { sent: 0, skippedQuota: 0, failed: 0, stoppedForStock: false }

      const item = await withStore(db, storeId, async (tx) => {
        const [row] = await tx
          .select({
            productTitle: product.title,
            productHandle: product.handle,
            variantTitle: variant.title,
          })
          .from(variant)
          .innerJoin(product, eq(product.id, variant.productId))
          .where(eq(variant.id, variantId))
        const [s] = await tx.select({ name: store.name }).from(store).where(eq(store.id, storeId))
        return {
          productTitle: row?.productTitle ?? '',
          productHandle: row?.productHandle ?? '',
          variantTitle: row?.variantTitle,
          storeName: s?.name ?? '',
        }
      })

      return sendRestockAlerts(
        {
          inStore: (fn) => withStore(db, storeId, fn),
          channels,
          quota,
          unlimited: settings.unlimited,
          batchSize: settings.batchSize,
          availableStock: (vId) => withStore(db, storeId, (tx) => availableStockFor(tx, vId)),
          buildMessage: (row, _channel) => ({
            data: {
              customerName: '',
              totalLabel: '',
              lines: [],
              paymentMethodLabel: '',
              // Links open on the store's own domain; the platform URL is the fallback.
              ...alertMessageData({
                ...item,
                origin: origin ?? '',
                unsubscribeToken: row.unsubscribeToken,
              }),
            },
          }),
          log: (message) => logger.info(message, { area: 'back-in-stock', storeId }),
        },
        storeId,
        variantId,
      )
    }),
    {
      connection,
      concurrency: QUEUE_LIMITS.backInStock.concurrency,
      // worker-rs takes the queue over when RUST_WORKER_JOBS names `back-in-stock`.
      autorun: !rustWorkerJobs(process.env.RUST_WORKER_JOBS).has('back-in-stock'),
      ...KEEP_FINISHED,
    },
  )
  return { queue, worker }
}
