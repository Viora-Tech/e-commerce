import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { CreatePaymentInput } from '@commerce/payments'
import { describe, expect, it } from 'vitest'
import { compareViews, flattenView, paramsViewOf, startViewOf } from './gateway-start-view'
import { compareDecision, type RsDecision, type TsDecision } from './place-order-compare'

/** The fake Rust's gateway_start.rs tests use, as the core request TS would build for it. */
const ORDER_ID = '0190aaaa-0000-7000-8000-000000000001'
const request = (over: Partial<CreatePaymentInput> = {}): CreatePaymentInput => ({
  orderId: ORDER_ID,
  orderNumber: 1042,
  amountPaise: 123_450,
  currency: 'INR',
  idempotencyKey: `${ORDER_ID}:2`,
  customer: {
    email: 'asha@example.in',
    phone: '+91 98765 43210',
    name: 'Asha Rani Verma',
    ip: '203.0.113.9',
  },
  shipping: {
    name: 'Asha Rani Verma',
    line1: '12 MG Road',
    city: 'Pune',
    state: 'mh',
    stateName: 'Maharashtra',
    postalCode: '411001',
    country: 'IN',
  },
  storefrontOrigin: 'https://shop.example.in',
  lines: [
    { title: 'Kunai mouse / Black', quantity: 1, unitPricePaise: 100_000, sku: 'KUN-BLK' },
    { title: 'Glass pad', quantity: 2, unitPricePaise: 10_000 },
  ],
  merchantName: 'Waimers',
  methods: ['upi', 'card'],
  ...over,
})

/** The shared fixture Rust checks its own views against. */
const fixture = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL(
        '../../../../storefront-rs/src/actions/checkout/gateway_start_fixture.json',
        import.meta.url,
      ),
    ),
    'utf8',
  ),
) as { start: unknown; params: Record<string, unknown> }

const PRIVATE = ['Asha', 'Verma', '98765', 'asha@', '203.0.113', 'MG Road', 'Pune', '411001']
const expectPrivate = (v: unknown) => {
  const text = JSON.stringify(v)
  for (const p of PRIVATE) expect(text, p).not.toContain(p)
}

describe('gateway start views', () => {
  it('match the fixture Rust is checked against, for every covered gateway', () => {
    const r = request()
    expect(compareViews('start', startViewOf('razorpay', r), fixture.start)).toEqual([])
    for (const provider of ['razorpay', 'cashfree', 'snapmint', 'velocity', 'decentro']) {
      const v = paramsViewOf(provider, r)
      expectPrivate(v)
      expect(compareViews(provider, v, fixture.params[provider]), provider).toEqual([])
    }
  })

  it('shape a draft, its attempt and the market charge', () => {
    const draft = request({
      orderNumber: undefined,
      draftNumber: 57,
      idempotencyKey: `${ORDER_ID}:1`,
    })
    const s = startViewOf('razorpay', draft)
    expect([s.ref, s.key]).toEqual(['draft', 'uuid:1'])
    const rz = paramsViewOf('razorpay', draft) as { receipt: string; notes: Record<string, string> }
    expect(rz.receipt).toBe('draft-D#')
    expect(rz.notes).toMatchObject({ draftNumber: 'D#', draft_id: 'uuid' })
    expect(paramsViewOf('cashfree', draft)).toMatchObject({ orderId: 'd#_hex8_1', orderNote: null })
    const abroad = startViewOf(
      'razorpay',
      request({ presentment: { currency: 'USD', amountMinor: 1480 } }),
    )
    expect(abroad.presentment).toBe('USD:1480')
  })

  it('answer a refusing builder with its fixed message, and nothing for offline ways', () => {
    const noPhone = request({ customer: { email: 'a@b.in', phone: '123' } })
    expect(paramsViewOf('cashfree', noPhone)).toEqual({
      error: 'Cashfree needs a 10-digit phone number',
    })
    expect(paramsViewOf('snapmint', noPhone)).toEqual({
      error: 'Snapmint needs a 10-digit Indian mobile number',
    })
    expect(paramsViewOf('velocity', request({ shipping: undefined }))).toEqual({
      error: 'Velocity needs a delivery address',
    })
    expect(paramsViewOf('decentro', request({ amountPaise: 499 }))).toEqual({
      error: 'Decentro takes UPI payments of ₹5 or more.',
    })
    expect(paramsViewOf('cod', request())).toBeNull()
    expect(paramsViewOf('manual', request())).toBeNull()
  })

  it('never lets a personal value into a row, even one a view forgot to mask', () => {
    const flat = flattenView({ customer: { email: 'a@b.in', name: null }, shipping_city: 'Pune' })
    expect(flat).toEqual({ 'customer.email': '*', 'customer.name': 'null', shipping_city: '*' })
    const diffs = compareViews(
      'start',
      { customer: { phone: '9876543210' } },
      { customer: { phone: null } },
    )
    expect(diffs).toEqual([{ field: 'start.customer.phone', ts: '*', rs: 'null' }])
  })
})

describe('the Pay-press compare with the gateway start', () => {
  const money = {
    subtotalPaise: 120_000,
    discountPaise: 0,
    shippingPaise: 3_450,
    adjustmentPaise: 0,
    taxPaise: 0,
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise: 0,
    totalPaise: 123_450,
  }
  const ts = (start: unknown, params: unknown): TsDecision => ({
    outcome: 'order',
    money,
    paymentMethod: 'razorpay',
    reuse: false,
    gateway: {
      provider: 'razorpay',
      amountPaise: 123_450,
      start: start as Record<string, unknown>,
      params: params as Record<string, unknown>,
    },
  })
  const rs = (start: unknown, params: unknown): RsDecision => ({
    outcome: 'order',
    money,
    paymentMethod: 'razorpay',
    draft: null,
    gateway: {
      provider: 'razorpay',
      amountPaise: 123_450,
      offline: false,
      start: start as Record<string, unknown>,
      params: params as Record<string, unknown>,
    },
  })

  it('agrees on the same start and names each differing leaf', () => {
    const r = request()
    const tsStart = startViewOf('razorpay', r)
    const tsParams = paramsViewOf('razorpay', r)
    expect(
      compareDecision(ts(tsStart, tsParams), rs(fixture.start, fixture.params.razorpay)),
    ).toEqual([])
    const other = {
      ...(fixture.params.razorpay as object),
      receipt: 'order-#',
      paymentCapture: false,
    }
    expect(compareDecision(ts(tsStart, tsParams), rs(fixture.start, other))).toEqual([
      { field: 'params.paymentCapture', ts: 'true', rs: 'false' },
      { field: 'params.receipt', ts: 'order-#-2', rs: 'order-#' },
    ])
  })

  it('skips the start when either side has none (an older Rust, a read-back that failed)', () => {
    expect(compareDecision(ts(null, null), rs(fixture.start, fixture.params.razorpay))).toEqual([])
    expect(compareDecision(ts(fixture.start, null), rs(undefined, undefined))).toEqual([])
  })
})
