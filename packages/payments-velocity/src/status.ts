/**
 * SOURCE OF TRUTH KEYWORDS: velocitySessionsStatus, normaliseVelocityWebhook, velocityEventId
 * WHAT:  Velocity's order sessions (Get Order Sessions, "Order Session Status Values") as our
 *        payment status, and its signed webhook (`payments.success` / `payments.failed`) as our
 *        webhook event.
 * WHY:   Pure, so the mapping is tested on its own. The webhook carries no amount: the amount
 *        comes from our own merchant order id when the webhook names it (order.ts); a webhook
 *        that names only Velocity's id is acknowledged and left to the return or the status
 *        check, which record the payment without an amount to compare.
 * WHERE: VelocityProvider (velocity.ts).
 */
import type { PaymentStatus, WebhookEvent } from '@commerce/payments'
import { readVelocityMerchantOrderId } from './order'

export type VelocitySession = {
  session_uuid?: unknown
  order_uuid?: unknown
  status?: unknown
  error?: { reason?: unknown; code?: unknown; description?: unknown } | null
}

const str = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : String(v)

/** The sessions list: a bare array, or one under `data` or `sessions`. */
export function velocitySessions(answer: unknown): VelocitySession[] {
  if (Array.isArray(answer)) return answer as VelocitySession[]
  if (answer && typeof answer === 'object') {
    const o = answer as Record<string, unknown>
    for (const k of ['data', 'sessions']) {
      if (Array.isArray(o[k])) return o[k] as VelocitySession[]
    }
  }
  return []
}

/** Statuses that end a session without a loan ("failed"; "expired" is listed as internal). */
const ENDED = new Set(['failed', 'expired'])

/**
 * What the order's sessions add up to. One completed session is a paid order (only one can
 * succeed). Else the latest session decides: ended is `failed`, anything else (created,
 * initiated, KYC and the other in-between steps) is still `pending`; no session yet is pending.
 */
export function velocitySessionsStatus(sessions: VelocitySession[]): {
  status: PaymentStatus
  sessionId: string | null
  reason: string | null
} {
  const done = sessions.find((s) => str(s.status).toLowerCase() === 'completed')
  if (done) return { status: 'captured', sessionId: str(done.session_uuid) || null, reason: null }
  const latest = sessions.at(-1)
  if (!latest) return { status: 'pending', sessionId: null, reason: null }
  const status = str(latest.status).toLowerCase()
  if (ENDED.has(status)) {
    const e = latest.error
    const reason = str(e?.description) || str(e?.reason) || `Velocity session ${status}`
    return { status: 'failed', sessionId: str(latest.session_uuid) || null, reason }
  }
  return { status: 'pending', sessionId: str(latest.session_uuid) || null, reason: null }
}

export type VelocityWebhook = {
  event?: unknown
  data?: { payment_id?: unknown; order_id?: unknown; status?: unknown } | null
}

/** One event per payment and event name: a retry of the same webhook is a duplicate. */
export const velocityEventId = (body: VelocityWebhook): string =>
  `${str(body.data?.payment_id) || str(body.data?.order_id)}:${str(body.event)}`

/**
 * The event a signature-checked webhook describes. `order_id` naming our merchant order id gives
 * the attempt's key and amount; Velocity's own id is used as the attempt reference as is. A
 * success without a known amount is `ignored` (never applied without the amount check); the
 * shopper's return or the status check records it.
 */
export function normaliseVelocityWebhook(body: VelocityWebhook): WebhookEvent {
  const name = str(body.event)
  const orderId = str(body.data?.order_id)
  const paymentId = str(body.data?.payment_id) || null
  const ours = readVelocityMerchantOrderId(orderId)
  const base = {
    providerRef: orderId,
    idempotencyKey: ours?.idempotencyKey ?? null,
    orderId: null,
    raw: body,
  }
  if (name === 'payments.success') {
    if (!ours) return { type: 'ignored', eventName: `${name}:amount-unknown`, raw: body }
    return {
      ...base,
      type: 'payment.captured',
      providerPaymentId: paymentId ?? orderId,
      amountPaise: ours.amountPaise,
    }
  }
  if (name === 'payments.failed') {
    return {
      ...base,
      type: 'payment.failed',
      providerPaymentId: paymentId,
      reason: 'Velocity did not approve the pay later plan',
    }
  }
  return { type: 'ignored', eventName: name || 'unknown', raw: body }
}
