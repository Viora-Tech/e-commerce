import type {
  CreatePaymentInput,
  PaymentProvider,
  PaymentStatus,
  RefundContext,
  WebhookEvent,
  WebhookVerification,
} from '@commerce/payments'

/* Test-only gateway for the payments suites. */

export type Delivery = {
  eventId: string
  type: 'payment.captured' | 'payment.failed'
  providerRef: string
  idempotencyKey?: string
  /** What the gateway says was paid; defaults to what that gateway order was created for. */
  amountPaise?: number
  /** Why a `payment.failed` failed; defaults to "declined". */
  reason?: string
}

/**
 * A Razorpay-shaped gateway without the network: orders are created pending,
 * and webhooks are JSON bodies signed with a header. Mirrors the real adapter's
 * shape so the platform code runs unchanged.
 */
export class GatewayDouble implements PaymentProvider {
  readonly id = 'gw'
  readonly label = 'Gateway double'
  readonly created: CreatePaymentInput[] = []
  failNext = false
  /** What the next `createPayment` rejects with instead of an Error (an SDK's plain object). */
  rejectNextWith: unknown = undefined
  /** Makes `fetchStatus` throw, as when the gateway is down. */
  fetchFails = false
  readonly status = new Map<string, PaymentStatus>()

  async createPayment(input: CreatePaymentInput) {
    if (this.failNext) {
      this.failNext = false
      throw new Error('gateway timeout')
    }
    if (this.rejectNextWith !== undefined) {
      const err = this.rejectNextWith
      this.rejectNextWith = undefined
      throw err
    }
    this.created.push(input)
    const providerRef = `order_${this.created.length}`
    return {
      providerRef,
      status: 'pending' as const,
      session: {
        kind: 'client' as const,
        provider: this.id,
        providerRef,
        publicKey: 'pk',
        options: {},
      },
    }
  }
  /** Like a real gateway: a payment on one of its orders is for that order's amount. */
  private amountFor(providerRef: string, idempotencyKey: string | undefined): number {
    const n = Number(providerRef.replace(/^order_/, ''))
    const byRef = Number.isInteger(n) ? this.created[n - 1] : undefined
    const byKey = this.created.find((c) => c.idempotencyKey === idempotencyKey)
    return (byRef ?? byKey)?.amountPaise ?? Number.MAX_SAFE_INTEGER
  }

  async confirm() {
    return { status: 'pending' as const, providerPaymentId: null }
  }
  async fetchStatus(ref: string) {
    if (this.fetchFails) throw new Error('gateway down')
    return { status: this.status.get(ref) ?? 'pending', providerPaymentId: null, amountPaise: 0 }
  }
  // Typed as `PaymentProvider` declares them, so suites can override with the full signature.
  async refund(
    _providerPaymentId: string,
    _amountPaise: number,
    _note?: string,
    _context?: RefundContext,
  ): Promise<{ providerRefundId: string; status: 'pending' | 'processed' }> {
    return { providerRefundId: 'rf', status: 'processed' as const }
  }
  parseWebhook({
    rawBody,
    headers,
  }: {
    rawBody: string
    headers: Record<string, string | undefined>
  }): WebhookVerification {
    if (headers.sig !== 'ok') return { ok: false as const, reason: 'bad signature' }
    const d = JSON.parse(rawBody) as Delivery
    const event: WebhookEvent =
      d.type === 'payment.captured'
        ? {
            type: d.type,
            providerRef: d.providerRef,
            idempotencyKey: d.idempotencyKey ?? null,
            providerPaymentId: `pay_${d.eventId}`,
            amountPaise: d.amountPaise ?? this.amountFor(d.providerRef, d.idempotencyKey),
            orderId: null,
            raw: d,
          }
        : {
            type: d.type,
            providerRef: d.providerRef,
            idempotencyKey: d.idempotencyKey ?? null,
            providerPaymentId: `pay_${d.eventId}`,
            reason: d.reason ?? 'declined',
            orderId: null,
            raw: d,
          }
    return { ok: true as const, eventId: d.eventId, event }
  }
}
