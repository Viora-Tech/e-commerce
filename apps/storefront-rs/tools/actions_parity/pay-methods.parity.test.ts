/**
 * The ways to pay checkout shows: the storefront's own `storeCheckoutMethods` (lib/payments.ts)
 * vs Rust (`POST /rs/actions/checkout/methods` `{currency?}`), one fresh store per case in the
 * TEST database. Compared: the whole answer (JSON, so `undefined` keys drop out as in the page).
 *
 * Cases: no settings, cash on delivery alone, the shop's own UPI / bank rows (one row off, rows
 * not ready), Razorpay on test and live keys (sealed secrets), keys a factory refuses, an app not
 * installed, a gateway switched off, Razorpay + Cashfree with a saved method row and routing,
 * adjustments, UPI confirmed automatically on Razorpay's keys, Decentro, Snapmint, Velocity with
 * order limits (live) and on test keys (staff only: a shopper never sees it), a gateway hidden in
 * its cool-down, a market abroad (cards + PayPal, the bank account in that currency, a currency
 * with no account), a broken settings row. The cases where TS would call a gateway (a Razorpay
 * token due for renewal, a hidden gateway's key check due) only check that Rust hands back.
 *
 * Run like cart.parity.test.ts (RS_BIN=..., bunx vitest ... pay-methods).
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { createDb, paymentGatewayHealth, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { encryptSecret } from '../../../../packages/core/src/secrets'

const SECRET = 'rs-parity-secret-not-real'
process.env.SETTINGS_SECRET = SECRET

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const PORT = Number(process.env.RS_METHODS_PORT ?? 4638)
const BASE = `http://127.0.0.1:${PORT}/rs/actions`

let rust: ChildProcess | null = null
const tally = { cases: 0, answers: 0, methods: 0, fallbacks: 0, mismatches: 0 }
const failed: string[] = []

beforeAll(async () => {
  const bin = process.env.RS_BIN
  if (!bin) throw new Error('RS_BIN: path to the built storefront-rs binary')
  rust = spawn(bin, [], {
    env: {
      ...process.env,
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_URL_DIRECT: process.env.DATABASE_URL,
      RS_ALLOW_UNSIGNED: '1',
      SETTINGS_SECRET: SECRET,
      TRUSTED_PROXY: 'cloudflare',
      PORT: String(PORT),
      CACHE_SECS: '0',
      POOL: '4',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  for (let i = 0; i < 300; i++) {
    const ok = await fetch(`http://127.0.0.1:${PORT}/healthz`).then(
      (r) => r.ok,
      () => false,
    )
    if (ok) return
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('storefront-rs did not start')
})

afterAll(async () => {
  rust?.kill()
  console.log(`PAY METHODS PARITY ${JSON.stringify(tally)}`)
  if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `TALLY pay-methods ${JSON.stringify(tally)}\n`)
  await owner.$client.end()
  await app.$client.end()
})

const enc = (v: string) => encryptSecret(v, SECRET)
const ALL_APPS = ['razorpay', 'cashfree', 'decentro', 'snapmint', 'velocity']

type Case = {
  label: string
  payments?: unknown
  installed?: string[]
  currency?: string | null
  health?: { gateway: string; retestInMs: number | null }[]
  /** TS would call out (token renewal, key check): only Rust's hand-back is checked. */
  handsBack?: string
}

let n = 0
async function seed(c: Case) {
  const [s] = await owner
    .insert(store)
    .values({ slug: `pm${n++}`, name: 'PM', address: { state: 'Haryana', pincode: '131028' }, ...(c.payments !== undefined ? { payments: c.payments as never } : {}), apps: { installed: c.installed ?? ALL_APPS } })
    .returning()
  const storeId = s?.id as string
  for (const h of c.health ?? []) {
    await owner.insert(paymentGatewayHealth).values({
      storeId,
      gateway: h.gateway,
      unhealthySince: new Date(Date.now() - 3600_000),
      lastError: 'Authentication failed',
      lastFailedAt: new Date(Date.now() - 3600_000),
      retestAfter: h.retestInMs === null ? null : new Date(Date.now() + h.retestInMs),
    })
  }
  return storeId
}

async function tsMethods(storeId: string, currency: string | null | undefined) {
  const { storeCheckoutMethods } = await import('../../../storefront/src/lib/payments')
  const r = await withStore(app, storeId, (tx) => storeCheckoutMethods(tx, storeId, { currency }))
  return JSON.parse(JSON.stringify(r))
}

async function rsMethods(storeId: string, currency: string | null | undefined) {
  const res = await fetch(`${BASE}/checkout/methods`, {
    method: 'POST',
    headers: { 'x-store-id': storeId, 'content-type': 'application/json' },
    body: JSON.stringify(currency === undefined ? {} : { currency }),
  })
  const text = await res.text()
  return { status: res.status, why: res.headers.get('x-rs-fallback'), body: res.status === 200 ? JSON.parse(text) : text }
}

const RZP_TEST = { keyId: 'rzp_test_parity', keySecret: enc('rzp-secret'), webhookSecret: enc('rzp-hook') }
const RZP_LIVE = { keyId: 'rzp_live_parity', keySecret: enc('rzp-secret'), webhookSecret: enc('rzp-hook'), enablePaypal: 'true' }
const CASHFREE = { appId: 'cf-app', secretKey: enc('cf-secret'), mode: 'test' }
const MANUAL = { upiId: 'shop@okaxis', payeeName: 'Parity Shop', bankName: 'HDFC Bank', accountName: 'Parity Shop', accountNumber: '50100012345678', ifsc: 'hdfc0001234' }
const VELOCITY = { merchantId: 'vm', apiKey: 'va', apiSecret: enc('vs'), webhookSecret: enc('vw'), mode: 'live', minOrderRupees: '1,500', maxOrderRupees: '₹ 2,00,000' }
const USD = { currency: 'USD', bankName: 'Citi', accountHolder: 'Parity', accountNumber: '123', routingCode: '021000089' }

const CASES: Case[] = [
  { label: 'no payment settings' },
  { label: 'cash on delivery alone', payments: { enabled: ['cod'] } },
  { label: 'own UPI + bank rows, COD with a fee', payments: { enabled: ['manual', 'cod'], providers: { manual: MANUAL }, adjustments: { cod: { type: 'fixed', value: 4900, label: 'COD fee' } } } },
  { label: 'own rows: UPI row off', payments: { enabled: ['manual'], providers: { manual: MANUAL }, manualRows: { upi: { on: false } } } },
  { label: 'own rows: bank only typed, bank row off', payments: { enabled: ['manual', 'cod'], providers: { manual: { bankName: 'HDFC', accountName: 'S', accountNumber: '1', ifsc: 'HDFC0001234' } }, manualRows: { bank: { on: false } } } },
  { label: 'own rows: bad UPI id', payments: { enabled: ['manual', 'cod'], providers: { manual: { upiId: 'not a upi', payeeName: 'X' } } } },
  { label: 'razorpay test keys + COD', payments: { enabled: ['razorpay', 'cod'], providers: { razorpay: RZP_TEST } } },
  { label: 'razorpay live keys, UPI discount', payments: { enabled: ['razorpay', 'cod'], providers: { razorpay: RZP_LIVE }, adjustments: { razorpay: { type: 'percent', value: -200, label: 'UPI offer' } } } },
  { label: 'razorpay keys a factory refuses', payments: { enabled: ['razorpay', 'cod'], providers: { razorpay: { keyId: 'pk_x', keySecret: 's', webhookSecret: 'w' } } } },
  { label: 'razorpay app not installed', installed: ['cashfree'], payments: { enabled: ['razorpay', 'cod'], providers: { razorpay: RZP_TEST } } },
  { label: 'razorpay switched off', payments: { enabled: ['razorpay', 'cod'], providers: { razorpay: RZP_TEST }, inactive: { razorpay: ['razorpay'] } } },
  {
    label: 'razorpay + cashfree, method row and routing',
    payments: {
      enabled: ['razorpay', 'cashfree', 'cod'],
      providers: { razorpay: RZP_TEST, cashfree: CASHFREE },
      methods: [{ id: 'card', on: true }, { id: 'upi', on: true }, { id: 'netbanking', on: false }, { id: 'wallet', on: true }, { id: 'cod', on: true }],
      routing: { order: ['cashfree', 'razorpay'], methods: { upi: 'razorpay' } },
    },
  },
  {
    label: 'two gateways, everything routed to one (the other takes none)',
    payments: { enabled: ['razorpay', 'cashfree'], providers: { razorpay: RZP_TEST, cashfree: CASHFREE }, routing: { order: ['razorpay', 'cashfree'], methods: {} } },
  },
  { label: 'razorpay EMI switch, no saved rows', payments: { enabled: ['razorpay'], providers: { razorpay: { ...RZP_TEST, enableEmi: 'true' } } } },
  { label: 'UPI confirmed automatically on Razorpay keys', payments: { enabled: ['razorpay_upi', 'razorpay', 'cod'], providers: { razorpay: RZP_TEST } } },
  { label: 'decentro + snapmint', payments: { enabled: ['decentro', 'snapmint', 'cod'], providers: { decentro: { clientId: 'c', clientSecret: enc('s'), consumerUrn: 'u', mode: 'live' }, snapmint: { merchantId: 'm', merchantKey: enc('k'), merchantToken: enc('t') } } } },
  { label: 'velocity live with order limits', payments: { enabled: ['velocity', 'cod'], providers: { velocity: VELOCITY } } },
  { label: 'velocity limits the wrong way round', payments: { enabled: ['velocity', 'cod'], providers: { velocity: { ...VELOCITY, minOrderRupees: '5000', maxOrderRupees: '100' } } } },
  { label: 'velocity on test keys: staff only', payments: { enabled: ['velocity', 'cod'], providers: { velocity: { ...VELOCITY, mode: 'test' } } } },
  { label: 'razorpay hidden in its cool-down', payments: { enabled: ['razorpay', 'cod'], providers: { razorpay: RZP_TEST } }, health: [{ gateway: 'razorpay', retestInMs: 3600_000 }] },
  { label: 'unhealthy gateway that is not enabled', payments: { enabled: ['cod'] }, health: [{ gateway: 'cashfree', retestInMs: null }] },
  {
    label: 'market abroad (USD): cards + PayPal, bank account in USD',
    currency: 'usd',
    payments: { enabled: ['razorpay', 'manual', 'cod'], providers: { razorpay: RZP_LIVE, manual: MANUAL }, intlBank: { on: true, accounts: [USD] }, adjustments: { razorpay: { type: 'fixed', value: 1000 } } },
  },
  { label: 'market abroad (GBP): no account in GBP', currency: 'GBP', payments: { enabled: ['razorpay', 'manual', 'cod'], providers: { razorpay: RZP_TEST, manual: MANUAL }, intlBank: { on: true, accounts: [USD] } } },
  { label: 'market abroad: only transfers abroad on', currency: 'USD', payments: { enabled: ['manual'], providers: { manual: {} }, intlBank: { on: true, accounts: [USD] } } },
  { label: 'rupees asked for explicitly', currency: 'INR', payments: { enabled: ['razorpay', 'cod'], providers: { razorpay: RZP_TEST } } },
  { label: 'broken settings row (reads as the defaults)', payments: { enabled: 'razorpay', providers: [] } },
  // TS would call out here: Rust must hand back before anything happens.
  {
    label: 'razorpay token due for renewal',
    payments: { enabled: ['razorpay'], providers: { razorpay: { keyId: 'rzp_live_o', accessToken: enc('at'), refreshToken: enc('rt'), accessExpiresAt: new Date(Date.now() + 86400_000).toISOString(), webhookSecret: enc('w') } } },
    handsBack: 'payment token refresh due',
  },
  { label: 'hidden gateway, key check due', payments: { enabled: ['razorpay', 'cod'], providers: { razorpay: RZP_TEST } }, health: [{ gateway: 'razorpay', retestInMs: -1000 }], handsBack: 'gateway key check due' },
]

describe('checkout ways to pay', () => {
  it('storeCheckoutMethods vs /rs/actions/checkout/methods', async () => {
    await resetDb(owner)
    for (const c of CASES) {
      tally.cases++
      const storeId = await seed(c)
      const r = await rsMethods(storeId, c.currency)
      try {
        if (c.handsBack) {
          expect(r.status, c.label).toBe(501)
          expect(r.why, c.label).toBe(c.handsBack)
          tally.fallbacks++
          continue
        }
        const t = await tsMethods(storeId, c.currency)
        if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `${JSON.stringify({ label: c.label, ts: { body: t }, rs: r })}\n`)
        expect(r.status, `${c.label}: ${r.why ?? ''} ${typeof r.body === 'string' ? r.body : ''}`).toBe(200)
        expect(r.body, c.label).toEqual(t)
        tally.answers++
        tally.methods += (t as unknown[]).length
      } catch (e) {
        tally.mismatches++
        failed.push(`${c.label}: ${(e as Error).message.split('\n')[0]}`)
      }
    }
    expect(failed, failed.join('\n')).toEqual([])
  })
})
