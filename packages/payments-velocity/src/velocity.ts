/**
 * Velocity pay later (BNPL), direct. Source: Velocity's "BNPL Integration — Checkout Partner API
 * Documentation" V4 (shared privately by Velocity), a server-to-server + redirect flow:
 * - Create Order `POST /merchant/api/orders` from our server (Basic auth + `X-Merchant-ID`); the
 *   answer's `velocity_order_id` is the attempt's reference.
 * - The shopper goes to `<checkout host>/payments?order_id&state&redirect_uri&api_key&merchant_id`
 *   and comes back to `<redirect_uri>?state=<state>`; Velocity signs nothing on that return, so
 *   the state is ours, signed by us (signature.ts), and the sessions API decides.
 * - Get Order Sessions `GET /merchant/api/orders/{order_uuid}/sessions`: the payment's status.
 * - Refund `POST /merchant/api/orders/{order_uuid}/initiate-refund`, full or partial.
 * - Check Eligibility `/merchant/api/check-eligibility` before the shopper picks it.
 * - Webhooks `payments.success` / `payments.failed`, HMAC SHA-256 in `X-Velocity-Signature`.
 */
import type {
  AvailabilityInput,
  ClientConfirmation,
  ConnectionTestResult,
  CreatePaymentInput,
  CreatePaymentResult,
  PaymentProvider,
  PaymentProviderFactory,
  PaymentStatus,
  RefundContext,
  WebhookVerification,
} from '@commerce/payments'
import { buildVelocityEligibility, readVelocityEligibility } from './eligibility'
import { CHECKOUT_HOSTS, VelocityApiError, type VelocityCall, velocityRequest } from './http'
import {
  buildVelocityOrder,
  isVelocityEmiType,
  paiseToRupees,
  readVelocityMerchantOrderId,
  type VelocityEmiType,
  velocityReturnUrl,
} from './order'
import {
  readVelocityState,
  VELOCITY_SIGNATURE_HEADER,
  velocityState,
  verifyVelocityWebhook,
} from './signature'
import {
  normaliseVelocityWebhook,
  type VelocityWebhook,
  velocityEventId,
  velocitySessions,
  velocitySessionsStatus,
} from './status'

export type VelocityConfig = {
  /** Velocity's merchant identifier (`X-Merchant-ID`, `merchant_id` on the redirect). */
  merchantId: string
  /** API key: Basic auth user, and the public `api_key` on the redirect. */
  apiKey: string
  /** API secret: Basic auth password; also signs our return `state`. */
  apiSecret: string
  /** The secret we give Velocity; it signs every webhook. */
  webhookSecret: string
  /** The plan the shopper is offered: Pay in 3, 4 or 6. */
  emiType: VelocityEmiType
  mode: 'test' | 'live'
}

/**
 * An optional order limit typed on the Connect page, in whole rupees (`"25,000"` → 25000): null
 * when empty (no limit), undefined when it is not a whole rupee amount. The product page and
 * checkout read the same saved text (`@commerce/plugin-emi` `rupeesFieldPaise`, checkout's
 * `velocityLimits`).
 */
export function orderLimitRupees(raw: string | undefined): number | null | undefined {
  const text = (raw ?? '').replace(/[,\s₹]/g, '')
  if (text === '') return null
  return /^\d{1,9}$/.test(text) ? Number(text) : undefined
}

/** The eligibility check gives up after this; checkout then shows Velocity (fail open). */
export const VELOCITY_ELIGIBILITY_TIMEOUT_MS = 5_000

type CreateOrderResponse = { velocity_order_id?: unknown; status?: unknown }
type RefundResponse = { success?: boolean; message?: string; data?: { refund_uuid?: unknown } }

export class VelocityProvider implements PaymentProvider {
  readonly id = 'velocity'
  readonly label = 'Velocity · Pay later in easy parts'
  /** Sandbox keys: only the store's staff see it at checkout; live mode shows to everyone. */
  readonly testStaffOnly = true

  constructor(
    private readonly config: VelocityConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  get mode(): 'test' | 'live' {
    return this.config.mode
  }

  private call<T>(call: VelocityCall): Promise<T> {
    return velocityRequest<T>(this.fetchImpl, this.config, call)
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    const body = buildVelocityOrder(input, this.config.emiType)
    const res = await this.call<CreateOrderResponse>({
      method: 'POST',
      path: '/merchant/api/orders',
      body,
    })
    const ref = typeof res.velocity_order_id === 'string' ? res.velocity_order_id.trim() : ''
    if (!ref) throw new Error('Velocity did not return an order id')
    // `storefrontOrigin` is checked in buildVelocityOrder.
    const url = new URL('/payments', CHECKOUT_HOSTS[this.config.mode])
    url.searchParams.set('order_id', ref)
    url.searchParams.set('state', velocityState(ref, this.config.apiSecret))
    url.searchParams.set('redirect_uri', velocityReturnUrl(input.storefrontOrigin ?? ''))
    url.searchParams.set('api_key', this.config.apiKey)
    url.searchParams.set('merchant_id', this.config.merchantId)
    return {
      providerRef: ref,
      status: 'pending',
      session: { kind: 'redirect', provider: this.id, providerRef: ref, url: url.toString() },
    }
  }

  private async sessions(ref: string) {
    try {
      const r = await this.call<unknown>({
        method: 'GET',
        path: `/merchant/api/orders/${encodeURIComponent(ref)}/sessions`,
      })
      return velocitySessions(r)
    } catch (err) {
      // An order Velocity has no record of yet: nothing paid, still open.
      if (err instanceof VelocityApiError && err.status === 404) return []
      throw err
    }
  }

  /** Get Order Sessions; it reports no amount, so `amountPaise` is 0 (unused by callers). */
  async fetchStatus(
    providerRef: string,
  ): Promise<{ status: PaymentStatus; providerPaymentId: string | null; amountPaise: number }> {
    const s = velocitySessionsStatus(await this.sessions(providerRef))
    return {
      status: s.status,
      providerPaymentId: s.status === 'captured' ? (s.sessionId ?? providerRef) : null,
      amountPaise: 0,
    }
  }

  /** The shopper is back: the sessions API decides, never the return itself. */
  async confirm(
    providerRef: string,
    _confirmation: ClientConfirmation,
  ): Promise<{ status: PaymentStatus; providerPaymentId: string | null }> {
    const s = await this.fetchStatus(providerRef)
    return { status: s.status, providerPaymentId: s.providerPaymentId }
  }

  /** `?state=` on the return: the Velocity order it names, and whether we signed it. */
  parseReturn(fields: Record<string, string>): { providerRef: string; verified: boolean } | null {
    const s = readVelocityState(fields.state, this.config.apiSecret)
    return s ? { providerRef: s.velocityOrderId, verified: s.verified } : null
  }

  parseWebhook(input: {
    rawBody: string
    headers: Record<string, string | undefined>
  }): WebhookVerification {
    // The worker lowercases header names.
    const signature = input.headers[VELOCITY_SIGNATURE_HEADER]
    if (!verifyVelocityWebhook(input.rawBody, signature, this.config.webhookSecret)) {
      return { ok: false, reason: 'bad signature' }
    }
    let body: VelocityWebhook
    try {
      const parsed: unknown = JSON.parse(input.rawBody)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, reason: 'invalid json' }
      }
      body = parsed as VelocityWebhook
    } catch {
      return { ok: false, reason: 'invalid json' }
    }
    if (!body.data?.order_id) return { ok: false, reason: 'no order id' }
    return { ok: true, eventId: velocityEventId(body), event: normaliseVelocityWebhook(body) }
  }

  /**
   * Refund flow: full or partial, one call each, against Velocity's order id. Velocity documents
   * no refund key of its own, so a retry after a lost answer can refund twice: our refund rows
   * are written once per call, and the order page shows what went back.
   */
  async refund(
    paymentId: string,
    amountPaise: number,
    _note?: string,
    context?: RefundContext,
  ): Promise<{ providerRefundId: string; status: 'pending' | 'processed' }> {
    const orderId = context?.providerRef ?? paymentId
    const body: Record<string, unknown> = {
      refund_type: context?.whole ? 'full' : 'partial',
      refund_amount: paiseToRupees(amountPaise),
    }
    // Our merchant order id, when the payment carries it (the webhook named it).
    if (readVelocityMerchantOrderId(paymentId)) body.merchant_order_id = paymentId
    const r = await this.call<RefundResponse>({
      method: 'POST',
      path: `/merchant/api/orders/${encodeURIComponent(orderId)}/initiate-refund`,
      body,
    })
    const id = r.data?.refund_uuid
    return {
      providerRefundId: typeof id === 'string' && id ? id : `${orderId}:${amountPaise}`,
      status: 'pending',
    }
  }

  /**
   * Check Eligibility. The document shows a GET with a JSON body, which `fetch` cannot send; we
   * POST the same body. Throws when there is no answer (an error, 5 s, an unknown shape); the
   * caller then lets the shopper try (fail open): Velocity still decides on its own page.
   */
  async checkAvailability(input: AvailabilityInput): Promise<boolean> {
    const body = buildVelocityEligibility(input)
    if (!body) return false
    const r = await this.call<unknown>({
      method: 'POST',
      path: '/merchant/api/check-eligibility',
      body,
      timeoutMs: VELOCITY_ELIGIBILITY_TIMEOUT_MS,
    })
    const eligible = readVelocityEligibility(r)
    if (eligible === null) throw new Error('Velocity eligibility answered in an unknown shape')
    return eligible
  }

  /** Read-only: the sessions of an order that cannot exist answer 404 on good keys, 401 on bad. */
  async testConnection(): Promise<ConnectionTestResult> {
    const ok = { ok: true, message: 'Connected. Velocity accepted these keys.' }
    try {
      await this.call({
        method: 'GET',
        path: `/merchant/api/orders/connection-test-${Date.now().toString(36)}/sessions`,
      })
      return ok
    } catch (err) {
      if (err instanceof VelocityApiError) {
        if (err.status === 404 || err.status === 422 || err.status === 400) return ok
        if (err.status === 401 || err.status === 403) {
          return {
            ok: false,
            message:
              "Velocity didn't accept these keys. Check the Merchant ID, API key and API secret, and that Sandbox or Live matches them.",
          }
        }
      }
      const message = err instanceof Error ? err.message : String(err)
      return { ok: false, message: `Could not reach Velocity: ${message}` }
    }
  }
}

export const velocityFactory: PaymentProviderFactory<VelocityConfig> = {
  id: 'velocity',
  label: 'Velocity',
  fields: [
    { key: 'merchantId', label: 'Merchant ID', required: true },
    { key: 'apiKey', label: 'API key', required: true },
    { key: 'apiSecret', label: 'API secret', secret: true, required: true },
    { key: 'webhookSecret', label: 'Webhook secret', secret: true, required: true, generate: true },
    {
      key: 'emiType',
      label: 'Plan',
      help: "'pay_in_3', 'pay_in_4' or 'pay_in_6'",
    },
    {
      key: 'minOrderRupees',
      label: 'Smallest order (₹)',
      help: 'Velocity shows only from this order amount, in whole rupees. Empty: no limit.',
    },
    {
      key: 'maxOrderRupees',
      label: 'Largest order (₹)',
      help: 'Velocity shows only up to this order amount, in whole rupees. Empty: no limit.',
    },
    {
      key: 'mode',
      label: 'Sandbox or live',
      help: "'test' uses Velocity's staging, 'live' takes real money",
      hidden: true,
    },
  ],
  methods: ['emi'],
  validateConfig(raw) {
    const r = (raw ?? {}) as Partial<
      Record<keyof VelocityConfig | 'minOrderRupees' | 'maxOrderRupees', string>
    >
    const errors: string[] = []
    if (!r.merchantId?.trim()) errors.push('merchantId is required')
    if (!r.apiKey?.trim()) errors.push('apiKey is required')
    if (!r.apiSecret) errors.push('apiSecret is required')
    if (!r.webhookSecret) errors.push('webhookSecret is required')
    if (r.emiType && !isVelocityEmiType(r.emiType)) {
      errors.push('emiType must be pay_in_3, pay_in_4 or pay_in_6')
    }
    const min = orderLimitRupees(r.minOrderRupees)
    const max = orderLimitRupees(r.maxOrderRupees)
    if (min === undefined) errors.push('minOrderRupees must be a whole rupee amount')
    if (max === undefined) errors.push('maxOrderRupees must be a whole rupee amount')
    if (min && max && min > max) errors.push('minOrderRupees must not be above maxOrderRupees')
    if (errors.length) return { ok: false, errors }
    return {
      ok: true,
      config: {
        merchantId: (r.merchantId as string).trim(),
        apiKey: (r.apiKey as string).trim(),
        apiSecret: r.apiSecret as string,
        webhookSecret: r.webhookSecret as string,
        emiType: isVelocityEmiType(r.emiType) ? r.emiType : 'pay_in_3',
        mode: r.mode === 'live' ? 'live' : 'test',
      },
    }
  },
  create: (config) => new VelocityProvider(config),
}
