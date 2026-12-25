import {
  AI_BULK_QUEUE,
  type AiBulkJob,
  type AiBulkQueue,
  APP_EVENTS_QUEUE,
  APP_JOBS_QUEUE,
  type AppEventJob,
  type AppEventQueue,
  type AppJobData,
  type AppJobQueue,
  CHANNEL_SYNC_QUEUE,
  type ChannelSyncJob,
  type ChannelSyncQueue,
  type MediaProcessJob,
  type MediaProcessQueue,
  NOTIFICATIONS_QUEUE,
  type NotificationJob,
  type NotificationQueue,
  PURCHASE_DOCUMENT_QUEUE,
  PUSH_QUEUE,
  type PurchaseDocumentJob,
  type PurchaseDocumentQueue,
  type PushJob,
  type PushQueue,
  STORE_EXPORT_QUEUE,
  type StoreExportJob,
  type StoreExportQueue,
  THEME_CONVERT_QUEUE,
  THEME_SCREENSHOT_QUEUE,
  type ThemeConvertJob,
  type ThemeConvertQueue,
  type ThemeScreenshotJob,
  type ThemeScreenshotQueue,
} from '@commerce/core'
import {
  AUTOMATION_STEP_QUEUE,
  type AutomationStepJob,
  type AutomationStepQueue,
} from '@commerce/core/automations/server'
import { INBOX_AI_QUEUE, type InboxAiJob, type InboxAiQueue } from '@commerce/core/inbox/server'
import {
  PIXELS_SEND_QUEUE,
  type PixelSendJob,
  type PixelSendQueue,
} from '@commerce/core/pixels/server'
import { logger } from '@commerce/observability/logging'
import { Queue } from 'bullmq'
import type IORedis from 'ioredis'
import type { QueueLimits } from './fair'
import { createConnection } from './redis'

export const HEARTBEAT_QUEUE = '{system}-heartbeat'
/**
 * The worker's scheduled sweeps (expiry, prunes, syncs, ticks), one job name per sweep, on one
 * queue with one BullMQ worker (`apps/worker/src/sweeps.ts`). Each sweep used to have its own
 * queue and worker, so its own Redis connection; the old queue names below stay for the
 * one-time cleanup on boot.
 */
export const SWEEPS_QUEUE = '{system}-sweeps'
/** Sweeps moved to the Rust worker (`RUST_WORKER_JOBS`, apps/worker-rs); empty unless that is set. */
export const SWEEPS_RS_QUEUE = '{system}-sweeps-rs'
/** Repeat job that polls open shipments. Braces keep every key on one slot. */
export const SHIPPING_TRACK_QUEUE = '{shipping}-track'
/** Repeat job that sends new orders to Shiprocket as pending orders (and takes back cancelled ones, RapidShyp too). */
export const ORDER_PUSH_QUEUE = '{shipping}-order-push'
/** Repeat job that cancels online-payment orders left unpaid past the store's window. */
export const UNPAID_EXPIRY_QUEUE = '{payments}-unpaid-expiry'
/** Repeat job that requests, reminds and applies the unpaid rule for pre-order balances. */
export const PREORDER_BALANCE_QUEUE = '{payments}-preorder-balance'
/** Repeat job that asks the gateways for fees their capture webhook did not carry. */
export const PAYMENT_FEES_QUEUE = '{payments}-fees'
/** Repeat job that nudges shoppers who left a basket behind. */
export const ABANDONED_SWEEP_QUEUE = '{abandoned}-sweep'
/** Repeat job that checks custom domains still waiting on DNS or a certificate. */
export const DOMAIN_VERIFY_QUEUE = '{domains}-verify'
/** One job per custom-domain HTTPS route to add or delete on the proxy (Dokploy). Platform work, one at a time. */
export const DOMAIN_ROUTE_QUEUE = '{domains}-route'
/** Repeat job that checks every registered store address and custom domain over TLS and retries missing certificates. */
export const DOMAIN_CERTIFICATE_QUEUE = '{domains}-certificate'
/** Repeat job that checks store sender email domains (pending, and verified ones daily). */
export const SENDER_EMAIL_VERIFY_QUEUE = '{sender-email}-verify'
/** Repeat job that claims undispatched outbox rows and fans them out. */
export const OUTBOX_RELAY_QUEUE = '{outbox}-relay'
/** Repeat tick that starts scheduled campaigns and runs due automation steps. */
export const MARKETING_TICK_QUEUE = '{marketing}-tick'
/** One job per sending campaign; works through recipients in batches. */
export const MARKETING_SEND_QUEUE = '{marketing}-send'
/** Repeat job that deletes Shopify import preview copies older than a week. */
export const IMPORT_SNAPSHOT_CLEANUP_QUEUE = '{imports}-snapshot-cleanup'
/** One job per confirmed image upload (or Shopify-import media row); runs the upload-time pipeline. */
export const MEDIA_PROCESS_QUEUE = '{media}-process'
/** One job per video to give a smaller storefront copy (ffmpeg); worked one at a time, never beside another encode. */
export const MEDIA_VIDEO_QUEUE = '{media}-video'
/** Repeat job that queues due review request and reminder emails (Reviews app). */
export const REVIEW_REQUESTS_QUEUE = '{reviews}-requests'
/** Reviews app: refreshes the AI "What customers say" summaries when new reviews arrive. */
export const REVIEW_SUMMARIES_QUEUE = '{reviews}-summaries'
/** Repeat job that approves affiliate commissions whose hold is over (Affiliates app). */
export const AFFILIATE_COMMISSIONS_QUEUE = '{affiliates}-commissions'
/** Repeat job that sends team members their daily summary at the hour each chose. */
export const MEMBER_DAILY_SUMMARY_QUEUE = '{members}-daily-summary'
/** Hourly: Home's smart cards rebuilt for each store not refreshed in the last 20 hours. */
export const HOME_CARDS_QUEUE = '{home}-cards'
/** Repeat job that queues each connected store's daily Google Search Console sync. */
export const SEARCH_CONSOLE_SWEEP_QUEUE = '{search-console}-sweep'
/** Hourly: plan renewals billed ahead, unpaid plans marked due, then paused after grace. */
export const BILLING_SWEEP_QUEUE = '{billing}-sweep'
/** Daily: MCP & API activity older than 90 days is deleted. */
export const API_ACTIVITY_PRUNE_QUEUE = '{api}-activity-prune'
/** Daily: Settings → Activity log rows older than a year are deleted. */
export const STORE_ACTIVITY_PRUNE_QUEUE = '{store}-activity-prune'
/** Daily: the Koomerce Shopify app's non-expiring offline tokens swapped for expiring ones. */
export const SHOPIFY_TOKEN_SWEEP_QUEUE = '{shopify}-token-sweep'
/** Every 15 minutes (with a GitHub token): open bug reports re-read from their GitHub issues. */
export const BUG_REPORT_SYNC_QUEUE = '{bug-reports}-sync'

/**
 * Worker concurrency and the per-store cap for every queue that carries store jobs (see
 * `./fair.ts`). The cap is what keeps one store's import, campaign or restock blast from
 * taking every slot: the rest stay free for other stores. Raising `concurrency` without
 * raising `perStore` gives other stores more room; raising `perStore` lets one busy store
 * go faster when it is alone. Documented in developer docs, Architecture, section 3.
 */
export const QUEUE_LIMITS = {
  notifications: { concurrency: 5, perStore: 3 },
  appEvents: { concurrency: 3, perStore: 2 },
  /** Shopify import runs and invoice PDF batches: one store's import never blocks its own PDFs. */
  appJobs: { concurrency: 4, perStore: 2 },
  marketingSend: { concurrency: 2, perStore: 1 },
  /** Defaults; `MEDIA_PROCESS_CONCURRENCY` / `MEDIA_PROCESS_PER_STORE` override them (the worker's `mediaProcessLimits`). */
  /* One image at a time: on the 2-vCPU box three parallel encodes starved the storefront (#1471). */
  mediaProcess: { concurrency: 1, perStore: 1 },
  backInStock: { concurrency: 2, perStore: 1 },
  storeExport: { concurrency: 2, perStore: 1 },
  /** Bulk "Write with AI" runs: one product at a time per store, so a 200-product run never starves another store's. */
  aiBulkWrite: { concurrency: 2, perStore: 1 },
  /** AI reads of uploaded supplier invoices and Bills of Entry: one at a time per store. */
  purchaseDocuments: { concurrency: 2, perStore: 1 },
  /** Automations: one job per outbox row a trigger listens to, then one per run step (design §8.5). */
  automationsTrigger: { concurrency: 10, perStore: 4 },
  automationsStep: { concurrency: 20, perStore: 4 },
  /** Pixels: one job per order event, then one Conversions API call per pixel and event. */
  pixelsOrder: { concurrency: 5, perStore: 2 },
  pixelsSend: { concurrency: 10, perStore: 3 },
  /** Inbox AI agent: one model call per shopper message; a busy store never holds up another's chat. */
  inboxAi: { concurrency: 6, perStore: 2 },
  /** Inbox replies sent on WhatsApp: one Graph call each; a busy store never holds up another's. */
  inboxWhatsapp: { concurrency: 5, perStore: 2 },
} as const satisfies Record<string, QueueLimits>

/**
 * What every worker keeps of its finished jobs. BullMQ keeps them all by default, and the
 * scheduled queues finish one every few seconds (the outbox relay every 5s), so without a cap
 * Dragonfly filled its 512 MB in about a week and refused new jobs, order emails included.
 * A job's own `removeOnComplete` still wins over this.
 */
export const KEEP_FINISHED = {
  removeOnComplete: { count: 100, age: 24 * 60 * 60 },
  removeOnFail: { count: 1000, age: 14 * 24 * 60 * 60 },
}

/**
 * Trim what queues kept before `KEEP_FINISHED` existed, in batches so no one script holds
 * Dragonfly for long. Run at worker start; on a trimmed queue it is a no-op.
 */
export async function trimFinishedJobs(connection: IORedis, queueNames: readonly string[]) {
  const BATCH = 5000
  for (const name of queueNames) {
    const queue = new Queue(name, { connection })
    try {
      for (const [type, graceMs] of [
        // The last hour only, so the first `count` trim after start has little left to do.
        ['completed', 60 * 60_000],
        ['failed', KEEP_FINISHED.removeOnFail.age * 1000],
      ] as const) {
        let removed = 0
        for (;;) {
          const ids = await queue.clean(graceMs, BATCH, type)
          removed += ids.length
          if (ids.length < BATCH) break
        }
        if (removed) logger.info('trimmed finished jobs', { queue: name, type, removed })
      }
    } finally {
      await queue.close()
    }
  }
}

/** Producer side of the notifications queue; satisfies core's NotificationQueue. */
export function createNotificationQueue(
  connection: IORedis,
): Queue<NotificationJob> & NotificationQueue {
  return new Queue<NotificationJob>(NOTIFICATIONS_QUEUE, { connection })
}

/**
 * One process-wide queue per app. Next.js re-evaluates modules in dev, so the
 * instance is cached on globalThis the same way the db client is.
 */
export function notificationQueue(redisUrl: string): NotificationQueue {
  const g = globalThis as { __notificationQueue?: NotificationQueue }
  if (!g.__notificationQueue) {
    g.__notificationQueue = createNotificationQueue(createConnection(redisUrl))
  }
  return g.__notificationQueue
}

export function createAppEventQueue(connection: IORedis): Queue<AppEventJob> & AppEventQueue {
  return new Queue<AppEventJob>(APP_EVENTS_QUEUE, { connection })
}

export function createAppJobQueue(connection: IORedis): Queue<AppJobData> & AppJobQueue {
  return new Queue<AppJobData>(APP_JOBS_QUEUE, { connection })
}

export type OutboxRelayJob = { storeId?: string }
export type { MediaProcessJob, MediaProcessQueue }

export function createOutboxRelayQueue(connection: IORedis): Queue<OutboxRelayJob> {
  return new Queue<OutboxRelayJob>(OUTBOX_RELAY_QUEUE, { connection })
}

/** Process-wide outbox relay queue, cached like the others. */
export function outboxRelayQueue(redisUrl: string): Queue<OutboxRelayJob> {
  const g = globalThis as { __outboxRelayQueue?: Queue<OutboxRelayJob> }
  if (!g.__outboxRelayQueue) {
    g.__outboxRelayQueue = createOutboxRelayQueue(createConnection(redisUrl))
  }
  return g.__outboxRelayQueue
}

/**
 * Best-effort immediate nudge for one store, meant to be called right after
 * a commit that wrote outbox rows (checkout, an admin action). The worker's
 * periodic sweep (every few seconds) is what guarantees delivery; this only
 * shaves the wait down to near-immediate. Cheap: one `add` call with a
 * per-second-bucket job id, so a burst of nudges for the same store
 * collapses into at most one extra relay run. Never throws: a Redis hiccup
 * must not turn a placed order into an error page.
 */
export async function nudgeOutboxRelay(
  queue: Queue<OutboxRelayJob>,
  storeId: string,
): Promise<void> {
  const bucket = Math.floor(Date.now() / 1000)
  try {
    await queue.add(
      'nudge',
      { storeId },
      { jobId: `nudge:${storeId}:${bucket}`, removeOnComplete: true, removeOnFail: true },
    )
  } catch (err) {
    logger.error('could not nudge the outbox relay', { storeId, error: err })
  }
}

export function createMediaProcessQueue(
  connection: IORedis,
): Queue<MediaProcessJob> & MediaProcessQueue {
  return new Queue<MediaProcessJob>(MEDIA_PROCESS_QUEUE, { connection })
}

/** Process-wide media-processing queue, cached like the others. */
export function mediaProcessQueue(redisUrl: string): MediaProcessQueue {
  const g = globalThis as { __mediaProcessQueue?: MediaProcessQueue }
  if (!g.__mediaProcessQueue) {
    g.__mediaProcessQueue = createMediaProcessQueue(createConnection(redisUrl))
  }
  return g.__mediaProcessQueue
}

export function createMediaVideoQueue(
  connection: IORedis,
): Queue<MediaProcessJob> & MediaProcessQueue {
  return new Queue<MediaProcessJob>(MEDIA_VIDEO_QUEUE, { connection })
}

/** Process-wide video-copy queue (`@commerce/core` compact-video), cached like the others. */
export function mediaVideoQueue(redisUrl: string): MediaProcessQueue {
  const g = globalThis as { __mediaVideoQueue?: MediaProcessQueue }
  if (!g.__mediaVideoQueue) {
    g.__mediaVideoQueue = createMediaVideoQueue(createConnection(redisUrl))
  }
  return g.__mediaVideoQueue
}

export { CHANNEL_SYNC_QUEUE, type ChannelSyncJob, type ChannelSyncQueue }

export function createChannelSyncQueue(
  connection: IORedis,
): Queue<ChannelSyncJob> & ChannelSyncQueue {
  return new Queue<ChannelSyncJob>(CHANNEL_SYNC_QUEUE, { connection })
}

/** Process-wide sales-channel sync queue ("Sync now", after Connect), cached like the others. */
export function channelSyncQueue(redisUrl: string): ChannelSyncQueue {
  const g = globalThis as { __channelSyncQueue?: ChannelSyncQueue }
  if (!g.__channelSyncQueue)
    g.__channelSyncQueue = createChannelSyncQueue(createConnection(redisUrl))
  return g.__channelSyncQueue
}

export type { StoreExportJob, StoreExportQueue }

export function createStoreExportQueue(
  connection: IORedis,
): Queue<StoreExportJob> & StoreExportQueue {
  return new Queue<StoreExportJob>(STORE_EXPORT_QUEUE, { connection })
}

/** Process-wide full-store-export queue, cached like the others. */
export function storeExportQueue(redisUrl: string): StoreExportQueue {
  const g = globalThis as { __storeExportQueue?: StoreExportQueue }
  if (!g.__storeExportQueue) {
    g.__storeExportQueue = createStoreExportQueue(createConnection(redisUrl))
  }
  return g.__storeExportQueue
}

export type { ThemeConvertJob, ThemeConvertQueue, ThemeScreenshotJob, ThemeScreenshotQueue }

/**
 * Process-wide theme convert queue (after a Shopify theme import or an Edit code publish),
 * consumed by worker-rs when `theme-convert` is in `RUST_WORKER_JOBS`.
 */
export function themeConvertQueue(redisUrl: string): ThemeConvertQueue {
  const g = globalThis as { __themeConvertQueue?: ThemeConvertQueue }
  if (!g.__themeConvertQueue) {
    g.__themeConvertQueue = new Queue<ThemeConvertJob>(THEME_CONVERT_QUEUE, {
      connection: createConnection(redisUrl),
    })
  }
  return g.__themeConvertQueue
}

/** Process-wide theme screenshot queue (after Publish and Save), cached like the others. */
export function themeScreenshotQueue(redisUrl: string): ThemeScreenshotQueue {
  const g = globalThis as { __themeScreenshotQueue?: ThemeScreenshotQueue }
  if (!g.__themeScreenshotQueue) {
    g.__themeScreenshotQueue = new Queue<ThemeScreenshotJob>(THEME_SCREENSHOT_QUEUE, {
      connection: createConnection(redisUrl),
    })
  }
  return g.__themeScreenshotQueue
}

export type { PushJob, PushQueue }

/** Staff browser push (`@commerce/core` push/): the outbox relay and "Send a test" add, the worker sends. */
export function pushQueue(redisUrl: string): PushQueue {
  const g = globalThis as { __pushQueue?: PushQueue }
  if (!g.__pushQueue) {
    g.__pushQueue = new Queue<PushJob>(PUSH_QUEUE, { connection: createConnection(redisUrl) })
  }
  return g.__pushQueue
}

export function createPushQueue(connection: IORedis): Queue<PushJob> & PushQueue {
  return new Queue<PushJob>(PUSH_QUEUE, { connection })
}

export type { AiBulkJob, AiBulkQueue }

export function createAiBulkQueue(connection: IORedis): Queue<AiBulkJob> & AiBulkQueue {
  return new Queue<AiBulkJob>(AI_BULK_QUEUE, { connection })
}

/** Process-wide bulk AI queue, cached like the others. */
export function aiBulkQueue(redisUrl: string): AiBulkQueue {
  const g = globalThis as { __aiBulkQueue?: AiBulkQueue }
  if (!g.__aiBulkQueue) g.__aiBulkQueue = createAiBulkQueue(createConnection(redisUrl))
  return g.__aiBulkQueue
}

export type { PurchaseDocumentJob, PurchaseDocumentQueue }

export function createPurchaseDocumentQueue(
  connection: IORedis,
): Queue<PurchaseDocumentJob> & PurchaseDocumentQueue {
  return new Queue<PurchaseDocumentJob>(PURCHASE_DOCUMENT_QUEUE, { connection })
}

/** Process-wide purchase document read queue, cached like the others. */
export function purchaseDocumentQueue(redisUrl: string): PurchaseDocumentQueue {
  const g = globalThis as { __purchaseDocumentQueue?: PurchaseDocumentQueue }
  if (!g.__purchaseDocumentQueue) {
    g.__purchaseDocumentQueue = createPurchaseDocumentQueue(createConnection(redisUrl))
  }
  return g.__purchaseDocumentQueue
}

/** Process-wide app jobs queue. */
export function appJobQueue(redisUrl: string): AppJobQueue {
  const g = globalThis as { __appJobQueue?: AppJobQueue }
  if (!g.__appJobQueue) g.__appJobQueue = createAppJobQueue(createConnection(redisUrl))
  return g.__appJobQueue
}

/** Process-wide app events queue, cached like the notification queue. */
export function appEventQueue(redisUrl: string): AppEventQueue {
  const g = globalThis as { __appEventQueue?: AppEventQueue }
  if (!g.__appEventQueue) g.__appEventQueue = createAppEventQueue(createConnection(redisUrl))
  return g.__appEventQueue
}

/** Producer side of the Automations step queue, cached like the others (API: run now, approvals, retry). */
export function automationStepQueue(redisUrl: string): AutomationStepQueue {
  const g = globalThis as { __automationStepQueue?: AutomationStepQueue }
  g.__automationStepQueue ??= new Queue<AutomationStepJob>(AUTOMATION_STEP_QUEUE, {
    connection: createConnection(redisUrl),
  })
  return g.__automationStepQueue
}

/** Producer side of the Inbox AI reply queue (the storefront's chat send action). */
export function inboxAiQueue(redisUrl: string): InboxAiQueue {
  const g = globalThis as { __inboxAiQueue?: InboxAiQueue }
  g.__inboxAiQueue ??= new Queue<InboxAiJob>(INBOX_AI_QUEUE, {
    connection: createConnection(redisUrl),
  })
  return g.__inboxAiQueue
}

/** Producer side of the Pixels send queue (the storefront's `/api/px` collector). */
export function pixelSendQueue(redisUrl: string): PixelSendQueue {
  const g = globalThis as { __pixelSendQueue?: PixelSendQueue }
  g.__pixelSendQueue ??= new Queue<PixelSendJob>(PIXELS_SEND_QUEUE, {
    connection: createConnection(redisUrl),
  })
  return g.__pixelSendQueue
}

export { Queue, Worker } from 'bullmq'
export type { default as IORedis } from 'ioredis'
export * from './cache'
export * from './fair'
export * from './health'
export { inboxHub, inboxPublisher } from './inbox'
export { redisRateLimiter } from './rate-limit'
export { createConnection, sharedRedis } from './redis'
export * from './visitors'
