import { logger } from '@commerce/observability/logging'
import {
  CourierError,
  timingSafeEqualString,
  type WebhookNotice,
  type WebhookRequest,
} from '@commerce/shipping'

/**
 * Shipway signs nothing, so the webhook URL pasted into Shipway (Track > Tracking Webhooks)
 * carries our secret as `?token=` (an `x-webhook-token` header works too). Fails closed without
 * a configured token. Only the AWBs are taken from the body (docs' "Callback Response format":
 * `awbno`, `current_status`, `status_time`): core re-reads each one through `track()` before
 * anything changes, so a forged status could never be applied as it was pushed.
 */
export function parseShipwayWebhook(
  provider: string,
  secret: string | undefined,
  request: WebhookRequest,
): WebhookNotice[] {
  if (!secret) {
    logger.error('webhook refused: no webhookSecret configured', { provider })
    throw new CourierError('auth', provider, 'Shipway webhook token is not configured.')
  }
  const got = (request.query?.token ?? request.headers['x-webhook-token'] ?? '').trim()
  if (!got || !timingSafeEqualString(got, secret)) {
    throw new CourierError('auth', provider, 'Shipway webhook token did not match.')
  }
  let body: unknown
  try {
    body = JSON.parse(request.rawBody)
  } catch (error) {
    throw new CourierError('bad_response', provider, 'Shipway webhook body was not JSON.', {
      cause: error,
    })
  }
  const items = Array.isArray(body) ? body : [body]
  return items.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const r = item as Record<string, unknown>
    const awb = String(r.awbno ?? '').trim()
    if (!awb) return []
    const status = String(r.current_status ?? r.scans_current_status ?? '')
    const at = String(r.status_time ?? r.scans_current_status_time ?? '')
    return [{ waybill: awb, eventId: `${awb}:${status}:${at}` }]
  })
}
