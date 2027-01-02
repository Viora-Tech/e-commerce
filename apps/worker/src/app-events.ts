import {
  APP_EVENTS_QUEUE,
  APP_JOBS_QUEUE,
  type AppEventJob,
  type AppJobData,
  type DeliverOptions,
  type DeliveryResult,
  type DispatchDeps,
  deliverNotification,
  deliverTestCopy,
  dispatchAppEvent,
  dispatchAppJob,
  dispatchAppJobFailure,
  installedApps,
  isFinalJobFailure,
  recordAppEventFailure,
  storageForStore,
  storeAppContext,
} from '@commerce/core'
import { getRegistries, registriesForStore } from '@commerce/core/registries'
import { type Db, type StoreTx, withStore } from '@commerce/db'
import type { Attachment, TemplateId } from '@commerce/notifications'
import { logger } from '@commerce/observability/logging'
import {
  fairProcessor,
  type IORedis,
  KEEP_FINISHED,
  type MediaProcessQueue,
  QUEUE_LIMITS,
  Worker,
} from '@commerce/queue'
import { rustWorkerJobs } from './sweeps'

type AppOpts = {
  settingsSecret: string
  storefrontUrl?: string | undefined
  /** Lets app jobs (the Shopify importer) queue the images they store for processing. */
  mediaProcess?: MediaProcessQueue | undefined
}

type NotifyInput = Parameters<NonNullable<DispatchDeps['notify']>>[1]

/** How an app's order email is sent: email channels, sent again on request, its files added. */
async function sendOptions(
  tx: StoreTx,
  storeId: string,
  input: NotifyInput,
  opts: AppOpts,
): Promise<DeliverOptions> {
  return {
    registry: (await registriesForStore(tx, storeId)).notifications,
    settingsSecret: opts.settingsSecret,
    storefrontUrl: opts.storefrontUrl,
    resend: true,
    requires: 'email',
    data: {
      documentLabel: input.documentLabel,
      document: input.document,
      links: input.links,
    },
    extras: async () => ({
      links: input.links ?? [],
      attachments: input.attachments ?? [],
    }),
  }
}

/** What `ctx.notify` resolves with: how many went out and each failure's reason. */
function sendSummary(results: DeliveryResult[]) {
  return {
    sent: results.filter((r) => r.ok).length,
    errors: results.flatMap((r) => (r.ok ? [] : [`${r.to}: ${r.error}`])),
  }
}

/** Everything app hooks and jobs need, resolved per store on demand. */
export function appDeps(db: Db, opts: AppOpts): DispatchDeps {
  return {
    db,
    plugins: getRegistries(),
    settingsSecret: opts.settingsSecret,
    storefrontUrl: opts.storefrontUrl ?? null,
    mediaProcess: opts.mediaProcess,
    storage: (storeId) =>
      withStore(db, storeId, async (tx) =>
        storageForStore(
          tx,
          storeId,
          (await registriesForStore(tx, storeId)).storage,
          opts.settingsSecret,
        ),
      ),
    log: (message) => logger.info(message, { area: 'app' }),
    notify: async (storeId, input) => {
      const results = await withStore(db, storeId, async (tx) =>
        deliverNotification(
          { storeId, tx },
          { orderId: input.orderId, template: input.template },
          await sendOptions(tx, storeId, input, opts),
        ),
      )
      return sendSummary(results)
    },
    // "Send a test copy to me": the staff member's address only, nothing recorded on the order.
    notifyTestCopy: async (storeId, input) => {
      const results = await withStore(db, storeId, async (tx) =>
        deliverTestCopy(
          { storeId, tx },
          { orderId: input.orderId, template: input.template, to: input.to },
          await sendOptions(tx, storeId, input, opts),
        ),
      )
      return sendSummary(results)
    },
  }
}

/**
 * Runs installed apps' lifecycle hooks (`order.paid`, `order.fulfilled`,
 * `refund.created`). A hook that throws fails the job so BullMQ retries with
 * backoff; hooks are idempotent, so a retry after a partial run is safe.
 */
export function createAppEventWorker(connection: IORedis, db: Db, opts: AppOpts) {
  const deps = appDeps(db, opts)
  const { concurrency, perStore } = QUEUE_LIMITS.appEvents
  const worker = new Worker<AppEventJob>(
    APP_EVENTS_QUEUE,
    fairProcessor(connection, APP_EVENTS_QUEUE, { perStore }, async (job) =>
      dispatchAppEvent(deps, job.data),
    ),
    {
      connection,
      concurrency,
      ...KEEP_FINISHED,
      // worker-rs takes the queue over when RUST_WORKER_JOBS names `app-events`.
      autorun: !rustWorkerJobs(process.env.RUST_WORKER_JOBS).has('app-events'),
    },
  )
  // A hook that threw on every retry shows as the app's problem on the Installed apps list.
  worker.on('failed', (job, error) => void onAppEventFailed(deps, job, error))
  return worker
}

/** What the two `failed` listeners read of the BullMQ job. */
type FailedJob<T> =
  | { data: T; attemptsMade: number; opts: { attempts?: number | undefined } }
  | undefined

/**
 * `{apps}-events`' `failed` listener: after the last attempt (or a stall-out) the hook's error is
 * recorded as the app's problem. Returns the handler's promise, or undefined when it was skipped
 * (not final); the handler's own error is only logged.
 */
export function onAppEventFailed(
  deps: DispatchDeps,
  job: FailedJob<AppEventJob>,
  error: { message: string } | undefined,
): Promise<void> | undefined {
  if (!job?.data || !isFinalJobFailure(job, error)) return undefined
  const data = job.data
  return recordAppEventFailure(deps, data, error?.message ?? 'failed').catch((err) =>
    logger.warn('app event failure could not be recorded', {
      storeId: data.storeId,
      pluginId: data.pluginId,
      error: err,
    }),
  )
}

/**
 * One line per app job run (an invoice email, a PDF render, an import batch): job name, app,
 * store, attempt, duration and outcome (ok, no handler, failed). Never the job's data or the error text, which can carry
 * a customer's email address (a failed send names the recipient).
 */
function appJobRun(
  data: AppJobData,
  attempt: number,
  started: number,
  outcome: 'ok' | 'no handler' | 'failed',
): void {
  const fields = {
    area: 'app',
    jobName: data.name,
    pluginId: data.pluginId,
    storeId: data.storeId,
    attempt: attempt + 1,
    ms: Date.now() - started,
    outcome,
  }
  if (outcome === 'failed') logger.warn('app job failed', fields)
  else logger.info('app job done', fields)
}

/**
 * Runs jobs apps queued for themselves: PDF renders, email batches, Shopify
 * imports. When a job fails for good (last retry, or stalled out because the
 * worker died under it, e.g. out of memory), the app's `jobFailed` handler
 * runs so its record (an import run) ends `failed` instead of `running` forever.
 */
export function createAppJobWorker(connection: IORedis, db: Db, opts: AppOpts) {
  const deps = appDeps(db, opts)
  const { concurrency, perStore } = QUEUE_LIMITS.appJobs
  const worker = new Worker<AppJobData>(
    APP_JOBS_QUEUE,
    fairProcessor(connection, APP_JOBS_QUEUE, { perStore }, (job) => runAppJob(deps, job)),
    {
      connection,
      concurrency,
      ...KEEP_FINISHED,
      // worker-rs takes the queue over when RUST_WORKER_JOBS names `app-jobs`.
      autorun: !rustWorkerJobs(process.env.RUST_WORKER_JOBS).has('app-jobs'),
    },
  )
  worker.on('failed', (job, error) => void onAppJobFailed(deps, job, error))
  return worker
}

/** `{apps}-jobs`' processor body: the app's job handler and one `appJobRun` line. */
export async function runAppJob(
  deps: DispatchDeps,
  job: { data: AppJobData; attemptsMade: number },
): Promise<{ ran: boolean }> {
  const started = Date.now()
  try {
    const result = await dispatchAppJob(deps, job.data)
    appJobRun(job.data, job.attemptsMade, started, result.ran ? 'ok' : 'no handler')
    return result
  } catch (error) {
    appJobRun(job.data, job.attemptsMade, started, 'failed')
    throw error
  }
}

/**
 * `{apps}-jobs`' `failed` listener: after the last attempt (or a stall-out) the app's `jobFailed`
 * handler runs. Returns its promise, or undefined when skipped; its own error is only logged.
 */
export function onAppJobFailed(
  deps: DispatchDeps,
  job: FailedJob<AppJobData>,
  error: { message: string } | undefined,
): Promise<unknown> | undefined {
  if (!job?.data || !isFinalJobFailure(job, error)) return undefined
  const data = job.data
  return dispatchAppJobFailure(deps, data, error?.message ?? 'failed').catch((err) =>
    logger.warn('app job failure handler failed', {
      storeId: data.storeId,
      pluginId: data.pluginId,
      jobName: data.name,
      error: err,
    }),
  )
}

/** Links and attachments installed apps add to one order email. */
export function appEmailExtras(db: Db, opts: AppOpts, storeId: string) {
  const deps = appDeps(db, opts)
  return async (input: { orderId: string; template: TemplateId }) => {
    const installed = await installedApps(db, storeId)
    if (installed.length === 0) return { links: [], attachments: [] as Attachment[] }
    const ctx = await storeAppContext(deps, storeId, `email:${input.template}`)
    const [links, attachments] = await Promise.all([
      deps.plugins.orderLinks(
        installed,
        { ...ctx, surface: 'email', template: input.template },
        input.orderId,
      ),
      deps.plugins.emailAttachments(installed, ctx, input),
    ])
    return { links, attachments }
  }
}
