/**
 * Delhivery's tracking webhook: the shared-secret check and the waybills a push names. The
 * adapter (delhivery.ts) re-runs `track()` for each one, so the pushed body's status is never
 * trusted.
 */

import { logger } from '@commerce/observability/logging'
import {
  CourierError,
  timingSafeEqualString,
  type WebhookNotice,
  type WebhookRequest,
} from '@commerce/shipping'

/**
 * Delhivery pushes a scan whenever it happens (Merchant Portal → API →
 * Webhooks); the public docs describe the delivery mechanism but not a
 * fixed signature header, so the only check this side can make is the
 * shared secret the merchant copies into both places (see
 * `DelhiveryConfig.webhookSecret`). We deliberately do not trust the
 * pushed payload's shape for status - `track()` is re-run for every AWB
 * this reports, so a change to Delhivery's webhook body never desyncs us
 * from what `track()` already returns correctly.
 */
export function parseDelhiveryWebhook(
  providerId: string,
  webhookSecret: string | undefined,
  request: WebhookRequest,
): WebhookNotice[] {
  // Fail closed: no configured secret means we cannot tell a genuine call
  // from a stray one, so every webhook is refused until one is set (the
  // Connect page marks it required for automatic tracking).
  if (!webhookSecret) {
    logger.error('webhook refused: no webhookSecret configured', { provider: 'delhivery' })
    throw new CourierError('auth', providerId, 'Delhivery webhook secret is not configured.')
  }
  const got = request.headers['x-webhook-token'] ?? request.headers.authorization ?? ''
  if (!timingSafeEqualString(got, webhookSecret)) {
    throw new CourierError('auth', providerId, 'Delhivery webhook token did not match.')
  }
  let body: unknown
  try {
    body = JSON.parse(request.rawBody)
  } catch (error) {
    throw new CourierError('bad_response', providerId, 'Delhivery webhook body was not JSON.', {
      cause: error,
    })
  }
  // Accept a few shapes: a single scan object, a `{ Shipment: {...} }`
  // wrapper (matches the tracking response), or an array of either.
  const awbOf = (o: unknown): string | undefined => {
    if (!o || typeof o !== 'object') return undefined
    const r = o as Record<string, unknown>
    const shipment = (r.Shipment ?? r.shipment ?? r) as Record<string, unknown> | undefined
    const awb = shipment?.AWB ?? shipment?.awb ?? shipment?.waybill ?? r.waybill
    return typeof awb === 'string' && awb ? awb : undefined
  }
  const items = Array.isArray(body) ? body : [body]
  const notices: WebhookNotice[] = []
  for (const item of items) {
    const waybill = awbOf(item)
    if (!waybill) continue
    const r = item as Record<string, unknown>
    const shipment = (r.Shipment ?? r.shipment ?? r) as Record<string, unknown>
    // A retry of the same scan must dedupe: without a timestamp the status stands in,
    // never the clock (each retry would otherwise re-fetch tracking, using up API quota).
    const status = shipment.Status as Record<string, unknown> | string | undefined
    const statusName = typeof status === 'string' ? status : (status?.Status ?? status?.StatusType)
    const stamp = shipment.StatusDateTime ?? shipment.statusDateTime ?? String(statusName ?? '')
    notices.push({ waybill, eventId: `${waybill}:${stamp}` })
  }
  return notices
}
