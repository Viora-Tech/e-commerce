/** Markets: an order on /us is charged, captured and refunded in dollars. Mocked client only. */
import type { CreatePaymentInput } from '@commerce/payments'
import { describe, expect, it, vi } from 'vitest'
import { chargesOf } from '../src/charges'
import { buildAbroadDisplayConfig, RazorpayProvider, razorpayFactory } from '../src/razorpay'
import { RazorpayUpiQrProvider } from '../src/upi-qr'
import { normaliseRazorpayWebhook } from '../src/webhook-events'

const config = { keyId: 'rzp_test_offline', keySecret: 'offline-secret', webhookSecret: 'whsec' }

const input: CreatePaymentInput = {
  orderId: 'o-1',
  orderNumber: 1042,
  amountPaise: 294_300,
  currency: 'INR',
  presentment: { currency: 'USD', amountMinor: 4455 },
  customer: { email: 'shopper@example.com' },
  methods: ['upi', 'card', 'netbanking'],
  idempotencyKey: 'o-1:1',
}

type Client = {
  orders: { create: (b: unknown) => Promise<unknown> }
  payments: {
    capture: (...a: unknown[]) => Promise<unknown>
    refund: (...a: unknown[]) => Promise<unknown>
  }
}
const clientOf = (p: RazorpayProvider) => (p as unknown as { client: Client }).client

describe('razorpay in a market currency', () => {
  it('creates the order in USD cents and opens Checkout with cards and PayPal only', async () => {
    const p = new RazorpayProvider(config)
    const create = vi.fn(async () => ({ id: 'order_usd' }))
    clientOf(p).orders.create = create
    const r = await p.createPayment(input)
    expect((create.mock.calls[0] as unknown[] | undefined)?.[0]).toMatchObject({ amount: 4455, currency: 'USD' })
    const options = r.session.kind === 'client' ? r.session.options : {}
    expect(options).toMatchObject({ amount: 4455, currency: 'USD' })
    expect(options.config).toEqual(buildAbroadDisplayConfig())
    const hidden = (buildAbroadDisplayConfig().display as { hide: { method: string }[] }).hide
    expect(hidden.map((h) => h.method)).toEqual(['upi', 'netbanking', 'emi', 'cardless_emi'])
  })

  it('keeps rupees and the store method row without a presentment', async () => {
    const p = new RazorpayProvider(config)
    const create = vi.fn(async () => ({ id: 'order_inr' }))
    clientOf(p).orders.create = create
    const { presentment: _, ...india } = input
    await p.createPayment(india)
    expect((create.mock.calls[0] as unknown[] | undefined)?.[0]).toMatchObject({ amount: 294_300, currency: 'INR' })
  })

  it('captures and refunds in the payment currency', async () => {
    const p = new RazorpayProvider(config)
    const capture = vi.fn(async () => ({ id: 'pay_1', status: 'captured' }))
    const refund = vi.fn(async () => ({ id: 'rfnd_1', amount: 1000, status: 'processed' }))
    clientOf(p).payments.capture = capture
    clientOf(p).payments.refund = refund
    await p.capture('pay_1', 294_300, { currency: 'USD', amountMinor: 4455 })
    expect(capture).toHaveBeenCalledWith('pay_1', 4455, 'USD')
    await p.refund('pay_1', 66_000, undefined, {
      presentment: { currency: 'USD', amountMinor: 1000 },
    })
    expect((refund.mock.calls[0] as unknown[] | undefined)?.[1]).toMatchObject({ amount: 1000 })
  })

  it('says which providers charge abroad', () => {
    expect(new RazorpayProvider(config).chargesPresentment).toBe(true)
    expect(new RazorpayUpiQrProvider(config).chargesPresentment).toBe(false)
  })

  it('reads the PayPal switch', () => {
    const r = razorpayFactory.validateConfig({ ...config, enablePaypal: 'true' })
    expect(r.ok && r.config.enablePaypal).toBe(true)
    expect(razorpayFactory.create({ ...config, enablePaypal: true }).offersPaypal).toBe(true)
  })

  it('webhooks carry the currency, and the fee gross is the rupee base amount', () => {
    const e = normaliseRazorpayWebhook({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_1',
            order_id: 'order_usd',
            amount: 4455,
            currency: 'USD',
            base_amount: 371_000,
            base_currency: 'INR',
            status: 'captured',
          },
        },
      },
    })
    expect(e).toMatchObject({ type: 'payment.captured', amountPaise: 4455, currency: 'USD' })
    expect(
      chargesOf({ amount: 4455, currency: 'USD', base_amount: 371_000, fee: 207 }).grossPaise,
    ).toBe(371_000)
    expect(chargesOf({ amount: 294_300, currency: 'INR' }).grossPaise).toBe(294_300)
  })

  it('reports the rupee base a foreign payment settled at (order #2575: £122.99 → ₹14,446)', () => {
    const c = chargesOf({
      amount: 12_299,
      currency: 'GBP',
      base_amount: 1_444_600,
      base_currency: 'INR',
      fee: 68_183,
      tax: 10_400,
      method: 'card',
      card: { type: 'debit', network: 'Visa', international: true },
    })
    expect(c).toMatchObject({
      feePaise: 68_183,
      feeTaxPaise: 10_400,
      settledBasePaise: 1_444_600,
      method: { kind: 'card', cardType: 'debit', international: true },
    })
    // Rupee payments and a base in some other currency carry none.
    expect(chargesOf({ amount: 294_300, currency: 'INR', fee: 5_000 }).settledBasePaise).toBe(
      undefined,
    )
    expect(
      chargesOf({ amount: 12_299, currency: 'GBP', base_amount: 12_299, base_currency: 'GBP' })
        .settledBasePaise,
    ).toBe(undefined)
  })
})
