import type { CreatePaymentInput } from '@commerce/payments'
import { describePaymentProvider } from '@commerce/payments/testing'
import { describe, expect, it, vi } from 'vitest'
import { VelocityApiError } from '../src/http'
import { readVelocityState, velocityState, velocityWebhookSignature } from '../src/signature'
import { orderLimitRupees, VelocityProvider, velocityFactory } from '../src/velocity'

/** Made-up keys: never a real merchant's. */
const config = {
  merchantId: 'MID_TEST',
  apiKey: 'test-api-key',
  apiSecret: 'test-api-secret',
  webhookSecret: 'test-webhook-secret',
  emiType: 'pay_in_3' as const,
  mode: 'test' as const,
}

const ORDER_UUID = '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0'
const HEX = ORDER_UUID.replace(/-/g, '')
const OUR_ID = `o1042_${HEX}_2_119900`

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

/** A fetch that answers each call in turn and records what was asked. Never the network. */
function mockFetch(...answers: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = []
  const fn = vi.fn(async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    const next = answers.shift()
    if (!next) throw new Error('unexpected fetch')
    if (next instanceof Error) throw next
    return next
  })
  return { fetch: fn as unknown as typeof fetch, calls }
}

const signed = (body: unknown) => {
  const rawBody = JSON.stringify(body)
  return {
    rawBody,
    headers: { 'x-velocity-signature': velocityWebhookSignature(rawBody, config.webhookSecret) },
  }
}

const success = {
  event: 'payments.success',
  data: { payment_id: 'pay_9', order_id: OUR_ID, status: 'success' },
}

const input = (over: Partial<CreatePaymentInput> = {}): CreatePaymentInput => ({
  orderId: ORDER_UUID,
  orderNumber: 1042,
  amountPaise: 119900,
  currency: 'INR',
  idempotencyKey: `${ORDER_UUID}:2`,
  customer: { name: 'Asha Verma', email: 'asha@example.com', phone: '+91 98765 43210' },
  shipping: {
    name: 'Asha Verma',
    line1: 'Opp. Park',
    line2: 'HSR Layout',
    city: 'Bengaluru',
    state: 'KA',
    stateName: 'Karnataka',
    postalCode: '560102',
    country: 'IN',
  },
  storefrontOrigin: 'https://shop.example.com',
  lines: [{ title: 'Mouse', quantity: 2, unitPricePaise: 50000 }],
  ...over,
})

describePaymentProvider('velocity', {
  create: () => new VelocityProvider(config, vi.fn() as unknown as typeof fetch),
  live: false,
  webhooks: {
    valid: signed(success),
    tampered: { ...signed(success), rawBody: JSON.stringify(success).replace('pay_9', 'pay_8') },
  },
})

describe('webhook signature', () => {
  it('accepts the hex HMAC of the raw body and refuses anything else', () => {
    const p = new VelocityProvider(config, vi.fn() as unknown as typeof fetch)
    const ok = signed(success)
    expect(p.parseWebhook(ok).ok).toBe(true)
    // Upper-case hex is the same signature.
    const upper = {
      ...ok,
      headers: { 'x-velocity-signature': ok.headers['x-velocity-signature'].toUpperCase() },
    }
    expect(p.parseWebhook(upper).ok).toBe(true)
    expect(p.parseWebhook({ rawBody: ok.rawBody, headers: {} }).ok).toBe(false)
    expect(p.parseWebhook({ ...ok, headers: { 'x-velocity-signature': 'abc' } }).ok).toBe(false)
    // Re-serialised JSON (spaces) is a different body: the raw body is what is signed.
    expect(p.parseWebhook({ ...ok, rawBody: JSON.stringify(success, null, 2) }).ok).toBe(false)
    const other = new VelocityProvider(
      { ...config, webhookSecret: 'other' },
      vi.fn() as unknown as typeof fetch,
    )
    expect(other.parseWebhook(ok).ok).toBe(false)
    const none = new VelocityProvider(
      { ...config, webhookSecret: '' },
      vi.fn() as unknown as typeof fetch,
    )
    expect(none.parseWebhook(ok).ok).toBe(false)
  })
})

describe('webhook events', () => {
  const p = new VelocityProvider(config, vi.fn() as unknown as typeof fetch)

  it('a success naming our id is a capture of the amount the order was opened for', () => {
    const r = p.parseWebhook(signed(success))
    expect(r).toMatchObject({
      ok: true,
      eventId: 'pay_9:payments.success',
      event: {
        type: 'payment.captured',
        providerRef: OUR_ID,
        idempotencyKey: `${ORDER_UUID}:2`,
        providerPaymentId: 'pay_9',
        amountPaise: 119900,
      },
    })
  })

  it('a failure is a failed attempt', () => {
    const r = p.parseWebhook(signed({ ...success, event: 'payments.failed' }))
    expect(r).toMatchObject({ ok: true, event: { type: 'payment.failed', providerRef: OUR_ID } })
  })

  it("a success naming only Velocity's id is acknowledged, never applied without an amount", () => {
    const r = p.parseWebhook(
      signed({ ...success, data: { ...success.data, order_id: 'vel_8hs72hs' } }),
    )
    expect(r).toMatchObject({ ok: true, event: { type: 'ignored' } })
    const f = p.parseWebhook(
      signed({ event: 'payments.failed', data: { payment_id: 'pay_1', order_id: 'vel_8hs72hs' } }),
    )
    expect(f).toMatchObject({
      ok: true,
      event: { type: 'payment.failed', providerRef: 'vel_8hs72hs', idempotencyKey: null },
    })
  })

  it('unknown events are ignored; bad shapes are refused', () => {
    expect(
      p.parseWebhook(signed({ event: 'refund.done', data: { order_id: OUR_ID } })),
    ).toMatchObject({
      ok: true,
      event: { type: 'ignored', eventName: 'refund.done' },
    })
    expect(p.parseWebhook(signed({ event: 'payments.success', data: {} })).ok).toBe(false)
    expect(p.parseWebhook(signed([1, 2])).ok).toBe(false)
  })
})

describe('createPayment', () => {
  it('creates the order with Basic auth and the merchant header, then sends the shopper to Velocity', async () => {
    const m = mockFetch(json(201, { velocity_order_id: 'vel_8hs72hs', status: 'created' }))
    const p = new VelocityProvider(config, m.fetch)
    const r = await p.createPayment(input())
    const call = m.calls[0]
    expect(call?.url).toBe('https://loki.stagingvelocity.in/merchant/api/orders')
    expect(call?.init.method).toBe('POST')
    const headers = call?.init.headers as Record<string, string>
    expect(headers.authorization).toBe(
      `Basic ${Buffer.from('test-api-key:test-api-secret').toString('base64')}`,
    )
    expect(headers['x-merchant-id']).toBe('MID_TEST')
    expect(JSON.parse(String(call?.init.body))).toEqual({
      order_id: OUR_ID,
      customer: {
        name: 'Asha Verma',
        email: 'asha@example.com',
        phone: '9876543210',
        address: {
          address_line_1: 'Opp. Park',
          address_line_2: 'HSR Layout',
          city: 'Bengaluru',
          state: 'Karnataka',
          country: 'India',
          zip: '560102',
        },
      },
      order_details: {
        total_price: 1199,
        total_discount: 0,
        total_tax: 0,
        line_items: [
          { name: 'Mouse', unit_price: 500, quantity: 2, total_price: 1000, discount: 0, tax: 0 },
          {
            name: 'Shipping and other charges',
            unit_price: 199,
            quantity: 1,
            total_price: 199,
            discount: 0,
            tax: 0,
          },
        ],
      },
      emi_type: 'pay_in_3',
    })
    expect(r.providerRef).toBe('vel_8hs72hs')
    expect(r.session.kind).toBe('redirect')
    const url = new URL(r.session.kind === 'redirect' ? r.session.url : '')
    expect(url.origin + url.pathname).toBe('https://checkout.stagingvelocity.in/payments')
    expect(url.searchParams.get('order_id')).toBe('vel_8hs72hs')
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://shop.example.com/checkout/return/velocity',
    )
    expect(url.searchParams.get('api_key')).toBe('test-api-key')
    expect(url.searchParams.get('merchant_id')).toBe('MID_TEST')
    expect(readVelocityState(url.searchParams.get('state') ?? '', config.apiSecret)).toEqual({
      velocityOrderId: 'vel_8hs72hs',
      verified: true,
    })
    // The secret never rides on the shopper's link.
    expect(url.toString()).not.toContain('test-api-secret')
  })

  it('a discount larger than the lines goes into total_discount; live uses the live hosts', async () => {
    const m = mockFetch(json(201, { velocity_order_id: 'vel_1' }))
    const p = new VelocityProvider({ ...config, mode: 'live', emiType: 'pay_in_6' }, m.fetch)
    const r = await p.createPayment(input({ amountPaise: 90000 }))
    const body = JSON.parse(String(m.calls[0]?.init.body))
    expect(m.calls[0]?.url).toBe('https://loki.velocity.in/merchant/api/orders')
    expect(body.order_details).toMatchObject({ total_price: 900, total_discount: 100 })
    expect(body.order_details.line_items).toHaveLength(1)
    expect(body.emi_type).toBe('pay_in_6')
    expect(r.session.kind === 'redirect' && r.session.url).toContain(
      'https://checkout.velocity.in/payments?',
    )
  })

  it('refuses what Velocity would refuse, before calling it', async () => {
    const m = mockFetch()
    const p = new VelocityProvider(config, m.fetch)
    await expect(p.createPayment(input({ customer: { phone: '12345' } }))).rejects.toThrow(/mobile/)
    await expect(p.createPayment(input({ shipping: undefined }))).rejects.toThrow(
      /delivery address/,
    )
    await expect(p.createPayment(input({ storefrontOrigin: undefined }))).rejects.toThrow(
      /store address/,
    )
    expect(m.calls).toHaveLength(0)
  })

  it('an answer without an order id, or an error, throws with Velocity’s words', async () => {
    const p1 = new VelocityProvider(config, mockFetch(json(201, {})).fetch)
    await expect(p1.createPayment(input())).rejects.toThrow(/order id/)
    const p2 = new VelocityProvider(
      config,
      mockFetch(json(422, { success: false, message: 'Invalid phone' })).fetch,
    )
    await expect(p2.createPayment(input())).rejects.toMatchObject({
      message: 'Invalid phone',
      status: 422,
    })
  })
})

describe('return and status', () => {
  it('reads our signed state; a changed state is not verified; no state is no return', () => {
    const p = new VelocityProvider(config, vi.fn() as unknown as typeof fetch)
    const state = velocityState('vel_1', config.apiSecret)
    expect(p.parseReturn({ state })).toEqual({ providerRef: 'vel_1', verified: true })
    expect(p.parseReturn({ state: state.replace('vel_1', 'vel_2') })).toEqual({
      providerRef: 'vel_2',
      verified: false,
    })
    expect(p.parseReturn({})).toBeNull()
  })

  it('a completed session is paid; the latest failed one is failed; none or in between is pending', async () => {
    const m = mockFetch(
      json(200, [
        { session_uuid: 's1', status: 'failed' },
        { session_uuid: 's2', status: 'completed' },
      ]),
      json(200, [
        {
          session_uuid: 's1',
          status: 'failed',
          error: { description: 'Rejected due to high enquiry' },
        },
      ]),
      json(200, { data: [{ session_uuid: 's1', status: 'kyc_initiated' }] }),
      json(404, { success: false, message: 'Not found' }),
    )
    const p = new VelocityProvider(config, m.fetch)
    expect(await p.fetchStatus('vel_1')).toEqual({
      status: 'captured',
      providerPaymentId: 's2',
      amountPaise: 0,
    })
    expect(m.calls[0]?.url).toBe(
      'https://loki.stagingvelocity.in/merchant/api/orders/vel_1/sessions',
    )
    expect(m.calls[0]?.init.method).toBe('GET')
    expect(await p.confirm('vel_1', {})).toEqual({ status: 'failed', providerPaymentId: null })
    expect((await p.fetchStatus('vel_1')).status).toBe('pending')
    expect((await p.fetchStatus('vel_1')).status).toBe('pending')
  })

  it('a server error on the status call throws (the caller retries later)', async () => {
    const p = new VelocityProvider(config, mockFetch(json(500, {})).fetch)
    await expect(p.fetchStatus('vel_1')).rejects.toBeInstanceOf(VelocityApiError)
  })
})

describe('refund', () => {
  it('a whole refund is full; a part refund is partial; amounts in rupees', async () => {
    const m = mockFetch(
      json(200, { success: true, data: { refund_uuid: 'rf_1' } }),
      json(200, { success: true, data: {} }),
    )
    const p = new VelocityProvider(config, m.fetch)
    const full = await p.refund(OUR_ID, 119900, undefined, { providerRef: 'vel_1', whole: true })
    expect(full).toEqual({ providerRefundId: 'rf_1', status: 'pending' })
    expect(m.calls[0]?.url).toBe(
      'https://loki.stagingvelocity.in/merchant/api/orders/vel_1/initiate-refund',
    )
    expect(JSON.parse(String(m.calls[0]?.init.body))).toEqual({
      refund_type: 'full',
      refund_amount: 1199,
      merchant_order_id: OUR_ID,
    })
    const part = await p.refund('s2', 10050, undefined, { providerRef: 'vel_1' })
    expect(part.status).toBe('pending')
    expect(JSON.parse(String(m.calls[1]?.init.body))).toEqual({
      refund_type: 'partial',
      refund_amount: 100.5,
    })
  })

  it('a refused refund throws', async () => {
    const p = new VelocityProvider(
      config,
      mockFetch(json(200, { success: false, message: 'Refund window closed' })).fetch,
    )
    await expect(p.refund('s2', 100, undefined, { providerRef: 'vel_1' })).rejects.toThrow(
      'Refund window closed',
    )
  })
})

describe('eligibility', () => {
  it('asks with the amount in rupees and the shopper; reads eligible and ineligible', async () => {
    const m = mockFetch(
      json(200, {
        success: true,
        data: { downpayment: 300, status: 'eligible', isEligible: true },
      }),
      json(200, {
        success: true,
        data: { downpayment: 3000, status: 'ineligible', isEligible: false },
      }),
      json(200, { success: true, data: {} }),
    )
    const p = new VelocityProvider(config, m.fetch)
    const ask = { amountPaise: 120000, customer: { name: 'Asha', phone: '9876543210' } }
    expect(await p.checkAvailability(ask)).toBe(true)
    expect(m.calls[0]?.url).toBe('https://loki.stagingvelocity.in/merchant/api/check-eligibility')
    expect(JSON.parse(String(m.calls[0]?.init.body))).toEqual({
      amount: 1200,
      customer: { name: 'Asha', phone: '9876543210' },
    })
    expect(await p.checkAvailability(ask)).toBe(false)
    await expect(p.checkAvailability(ask)).rejects.toThrow(/unknown shape/)
  })

  it('no Indian mobile: not offered, nothing asked', async () => {
    const m = mockFetch()
    const p = new VelocityProvider(config, m.fetch)
    expect(await p.checkAvailability({ amountPaise: 100, customer: { phone: '' } })).toBe(false)
    expect(m.calls).toHaveLength(0)
  })
})

describe('testConnection', () => {
  it('404 on good keys is connected; 401 is refused; never creates anything', async () => {
    const m = mockFetch(json(404, { success: false }), json(401, { message: 'Unauthorized' }))
    const p = new VelocityProvider(config, m.fetch)
    expect((await p.testConnection()).ok).toBe(true)
    expect((await p.testConnection()).ok).toBe(false)
    expect(m.calls.every((c) => c.init.method === 'GET')).toBe(true)
  })
})

describe('factory', () => {
  it('needs the four keys; plan defaults to Pay in 3; refuses an unknown plan', () => {
    expect(velocityFactory.validateConfig({}).ok).toBe(false)
    const ok = velocityFactory.validateConfig({
      merchantId: ' MID ',
      apiKey: 'k',
      apiSecret: 's',
      webhookSecret: 'w',
    })
    expect(ok).toMatchObject({
      ok: true,
      config: { merchantId: 'MID', emiType: 'pay_in_3', mode: 'test' },
    })
    expect(
      velocityFactory.validateConfig({
        merchantId: 'm',
        apiKey: 'k',
        apiSecret: 's',
        webhookSecret: 'w',
        emiType: 'pay_in_12',
      }).ok,
    ).toBe(false)
  })

  it('takes optional whole-rupee order limits, smallest not above largest', () => {
    const keys = { merchantId: 'm', apiKey: 'k', apiSecret: 's', webhookSecret: 'w' }
    const check = (min: string, max: string) =>
      velocityFactory.validateConfig({ ...keys, minOrderRupees: min, maxOrderRupees: max }).ok
    expect(check('', '')).toBe(true)
    expect(check('1,500', '50000')).toBe(true)
    expect(check('1500.50', '')).toBe(false)
    expect(check('60000', '50000')).toBe(false)
    expect(orderLimitRupees(' ₹25,000 ')).toBe(25_000)
    expect(orderLimitRupees('')).toBeNull()
    expect(orderLimitRupees('abc')).toBeUndefined()
  })
})
