/**
 * SOURCE OF TRUTH KEYWORDS: velocityWebhookSignature, verifyVelocityWebhook, velocityState, readVelocityState
 * WHAT:  Velocity's webhook signature ("Webhook Security (HMAC Verification)"): the hex HMAC
 *        SHA-256 of the raw request body, keyed with the webhook secret we gave Velocity, sent in
 *        `X-Velocity-Signature`, compared in constant time. Also our own `state` on the shopper's
 *        redirect: Velocity's order id plus our HMAC of it, so the return (which Velocity does
 *        not sign) proves it is a link we made.
 * WHY:   The signature is the only thing that proves a webhook came from Velocity. The return
 *        carries nothing but `state`, so we sign it ourselves.
 * WHERE: VelocityProvider.parseWebhook, createPayment and parseReturn (velocity.ts).
 */
import { createHmac } from 'node:crypto'
import { safeEqual } from '@commerce/payments'

export const VELOCITY_SIGNATURE_HEADER = 'x-velocity-signature'

/** `hmac('sha256', raw body, webhook secret)` as lowercase hex. */
export const velocityWebhookSignature = (rawBody: string, webhookSecret: string): string =>
  createHmac('sha256', webhookSecret).update(rawBody, 'utf8').digest('hex')

/** True only for a signature made with `webhookSecret` over exactly this raw body. */
export function verifyVelocityWebhook(
  rawBody: string,
  received: string | undefined,
  webhookSecret: string,
): boolean {
  if (!webhookSecret || !received) return false
  const expected = velocityWebhookSignature(rawBody, webhookSecret)
  return safeEqual(expected, received.trim().toLowerCase())
}

const stateMac = (velocityOrderId: string, secret: string) =>
  createHmac('sha256', secret)
    .update(`velocity-return:${velocityOrderId}`)
    .digest('hex')
    .slice(0, 32)

/** `<velocity order id>.<our 32-hex HMAC of it>`, keyed with the API secret. */
export const velocityState = (velocityOrderId: string, secret: string): string =>
  `${velocityOrderId}.${stateMac(velocityOrderId, secret)}`

/** The Velocity order id in a `state`, and whether we signed it; null when it names none. */
export function readVelocityState(
  state: string | undefined,
  secret: string,
): { velocityOrderId: string; verified: boolean } | null {
  const s = (state ?? '').trim()
  const dot = s.lastIndexOf('.')
  if (dot <= 0) return null
  const velocityOrderId = s.slice(0, dot)
  const mac = s.slice(dot + 1)
  return {
    velocityOrderId,
    verified: !!secret && safeEqual(stateMac(velocityOrderId, secret), mac),
  }
}
