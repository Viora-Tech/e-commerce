import {
  createRedisConcurrencyStore,
  createRedisRateLimitStore,
  growthExitCheck,
  growthSweep,
  storeAppContext,
} from '@commerce/core'
import {
  AUTOMATION_STEP_QUEUE,
  AUTOMATION_TRIGGER_QUEUE,
  type AutomationStepJob,
  type AutomationTriggerJob,
  actionResolver,
  deliverContractAlertRow,
  deliverGatewayAlertRow,
  deliverOwnerAlertRow,
  type EngineDeps,
  evaluateRules,
  loadSubjectData,
  registerBuiltinActions,
  runStepJob,
  runTickJob,
  runTriggerJob,
  type TickSweep,
} from '@commerce/core/automations/server'
import { getRegistries } from '@commerce/core/registries'
import type { Db, StoreTx } from '@commerce/db'
import { logger } from '@commerce/observability/logging'
import {
  fairProcessor,
  type IORedis,
  KEEP_FINISHED,
  type MediaProcessQueue,
  QUEUE_LIMITS,
  Queue,
  Worker,
} from '@commerce/queue'
import { appDeps } from './app-events'
import { rustWorkerJobs } from './sweeps'

/** How often due waits, retries, lost runs, approvals and schedules are picked up. */
export const AUTOMATIONS_TICK_MS = 30_000

type Opts = {
  settingsSecret: string
  storefrontUrl: string
  /** For the link in owner alert emails. */
  adminUrl: string
  mediaProcess?: MediaProcessQueue | undefined
}

/**
 * The Automations engine on three queues (design §8.5). The outbox relay queues one trigger job
 * per row a trigger listens to; it starts runs and queues each run's step job. A step job walks
 * its run node by node (each node its own transaction) until it waits, asks or ends; a wait or a
 * retry queues the next generation delayed. A 30 s tick re-queues anything due from the
 * database, so a Redis loss only delays runs. Trigger and step jobs share out per store
 * (`fairProcessor`), so one store's flood never slows the rest.
 */
export function createAutomationsWorker(connection: IORedis, db: Db, opts: Opts) {
  registerBuiltinActions({
    settingsSecret: opts.settingsSecret,
    storefrontUrl: opts.storefrontUrl,
    // The HTTP action's per-store rate and in-flight caps live in the BullMQ Redis, so they
    // hold across every worker copy rather than per process.
    rateLimit: createRedisRateLimitStore(connection),
    concurrency: createRedisConcurrencyStore(connection),
  })
  const log = (message: string) => logger.info(message, { area: 'automations' })
  const apps = appDeps(db, opts)
  const plugins = getRegistries().plugins
  const deps: EngineDeps = {
    evaluate: evaluateRules,
    loadSubject: loadSubjectData,
    resolveAction: actionResolver({
      plugins,
      pluginContext: (storeId, pluginId) =>
        storeAppContext(apps, storeId, `automation:${pluginId}`),
    }),
    // Growth's marketing exits (converted, cart bought, unsubscribed); null for other runs.
    exitCheck: growthExitCheck,
    log,
  }
  // Growth's sweep triggers (abandoned checkout and cart, lapsed customers), run per store by
  // the tick; the runs they start come back in the same tick's due list.
  const sweeps = [
    (tx: StoreTx, storeId: string, now: Date, start: Parameters<TickSweep>[3]) =>
      growthSweep(tx, storeId, opts.settingsSecret, now, start),
  ]

  // A queue on RUST_WORKER_JOBS (`automations-trigger`, `automations-step`) is consumed by the
  // Rust worker (apps/worker-rs): its TS worker is made but never started.
  const rust = rustWorkerJobs(process.env.RUST_WORKER_JOBS)

  const triggerQueue = new Queue<AutomationTriggerJob>(AUTOMATION_TRIGGER_QUEUE, { connection })
  const stepQueue = new Queue<AutomationStepJob>(AUTOMATION_STEP_QUEUE, { connection })

  const trigger = new Worker<AutomationTriggerJob>(
    AUTOMATION_TRIGGER_QUEUE,
    fairProcessor(
      connection,
      AUTOMATION_TRIGGER_QUEUE,
      QUEUE_LIMITS.automationsTrigger,
      async (job) =>
        // An owner alert row (80% / 100% of runs, a workflow switched off, a payment gateway that
        // refused the store's keys) or contract news is emailed, not run.
        (await deliverOwnerAlertRow(db, job.data, opts)) ||
        (await deliverGatewayAlertRow(db, job.data, opts)) ||
        (await deliverContractAlertRow(db, job.data, opts))
          ? { alert: true }
          : runTriggerJob(db, job.data, stepQueue, log),
    ),
    {
      connection,
      concurrency: QUEUE_LIMITS.automationsTrigger.concurrency,
      autorun: !rust.has('automations-trigger'),
      ...KEEP_FINISHED,
    },
  )

  const step = new Worker<AutomationStepJob>(
    AUTOMATION_STEP_QUEUE,
    fairProcessor(connection, AUTOMATION_STEP_QUEUE, QUEUE_LIMITS.automationsStep, async (job) => {
      const r = await runStepJob(db, job.data, deps, stepQueue)
      return { nodes: r.nodes, parked: r.parked?.status ?? 'done' }
    }),
    {
      connection,
      concurrency: QUEUE_LIMITS.automationsStep.concurrency,
      autorun: !rust.has('automations-step'),
      ...KEEP_FINISHED,
    },
  )

  const tick = () => runTickJob(db, stepQueue, log, sweeps)

  return { trigger, step, tick, triggerQueue, stepQueue }
}
