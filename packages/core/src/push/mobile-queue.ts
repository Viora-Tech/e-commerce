/** SOURCE OF TRUTH: merchant app push queue — WHAT: the BullMQ queue the worker sends the merchant app's new-order pushes (Expo) from, and its job: one `order.placed` outbox row / WHY: kept apart from the browser push queue so an Expo outage and a Web Push outage retry on their own, and the row's id as the job id keeps a re-dispatched row from pushing twice */
import type { OutboxEventType } from '../outbox/types'

/** BullMQ queue name. */
export const MOBILE_PUSH_QUEUE = '{push}-mobile'

export type MobilePushJob = { storeId: string; outboxId: string }

export type MobilePushQueue = {
  add(
    name: string,
    data: MobilePushJob,
    opts?: {
      jobId?: string
      attempts?: number
      backoff?: { type: 'exponential' | 'fixed'; delay: number }
      removeOnComplete?: boolean | number
      removeOnFail?: boolean | number
    },
  ): Promise<unknown>
}

/** The outbox events the merchant app gets a push for. */
export const MOBILE_PUSH_OUTBOX_TYPES: ReadonlySet<OutboxEventType> = new Set<OutboxEventType>([
  'order.placed',
])

/** A few tries over about a minute; a new-order alert an hour late is worth little. */
const ATTEMPTS = 3
const BACKOFF_MS = 10_000

/** Queues the app push for one outbox row. Keyed by the row: a second dispatch is a no-op. */
export async function enqueueMobilePushForRow(
  queue: MobilePushQueue,
  row: { id: string; storeId: string },
): Promise<void> {
  await queue.add(
    'row',
    { storeId: row.storeId, outboxId: row.id },
    {
      jobId: `mobile-push-${row.id}`,
      attempts: ATTEMPTS,
      backoff: { type: 'exponential', delay: BACKOFF_MS },
      removeOnComplete: 1000,
      removeOnFail: 1000,
    },
  )
}
