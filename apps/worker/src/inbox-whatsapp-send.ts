import { storeNotificationChannels } from '@commerce/core'
import {
  INBOX_WHATSAPP_QUEUE,
  type InboxWhatsappJob,
  inboxWhatsappDbIo,
  publishInboxEvents,
  sendInboxWhatsappReply,
} from '@commerce/core/inbox/server'
import { registriesForStore } from '@commerce/core/registries'
import type { Db } from '@commerce/db'
import {
  fairProcessor,
  type IORedis,
  KEEP_FINISHED,
  QUEUE_LIMITS,
  Queue,
  Worker,
} from '@commerce/queue'
import { rustWorkerJobs } from './sweeps'

/**
 * Inbox replies on WhatsApp: one job per staff reply in a WhatsApp thread (the outbox relay
 * queues it from `inbox.whatsapp_reply`). The run sends the text from the store's number with
 * the store's own WhatsApp channel (Settings → Notifications), saves the wamid or the failure,
 * and this worker tells the staff inbox. A rate limit or a Meta outage throws, so BullMQ tries
 * again with backoff; the last try saves `failed` instead of throwing. Fair per store.
 */
export function createInboxWhatsappSendWorker(
  connection: IORedis,
  db: Db,
  opts: { settingsSecret: string; previousSecrets?: string[] | undefined },
) {
  const queue = new Queue<InboxWhatsappJob>(INBOX_WHATSAPP_QUEUE, { connection })
  const io = inboxWhatsappDbIo(db, async (tx, storeId) =>
    storeNotificationChannels(tx, storeId, {
      registry: (await registriesForStore(tx, storeId)).notifications,
      settingsSecret: opts.settingsSecret,
      previousSecrets: opts.previousSecrets,
    }),
  )
  const worker = new Worker<InboxWhatsappJob>(
    INBOX_WHATSAPP_QUEUE,
    fairProcessor(connection, INBOX_WHATSAPP_QUEUE, QUEUE_LIMITS.inboxWhatsapp, async (job) => {
      const result = await sendInboxWhatsappReply(io, job.data, {
        attemptsMade: job.attemptsMade,
        attempts: job.opts.attempts ?? 1,
      })
      if (result.done === 'retry') throw new Error(`WhatsApp send will retry: ${result.error}`)
      if (result.done === 'skipped') return `skipped: ${result.why}`
      await publishInboxEvents(connection, result.events)
      return result.done
    }),
    {
      connection,
      concurrency: QUEUE_LIMITS.inboxWhatsapp.concurrency,
      // worker-rs takes the queue over when RUST_WORKER_JOBS names `inbox-whatsapp-send`.
      autorun: !rustWorkerJobs(process.env.RUST_WORKER_JOBS).has('inbox-whatsapp-send'),
      ...KEEP_FINISHED,
    },
  )
  return { queue, worker }
}
