/** SOURCE OF TRUTH: checkout phone code tests — who may see the last address: wrong, expired, reused and other-purpose codes, another cart, store or number, unknown numbers, a number changed afterwards, erased customers, and when a store can send codes at all */
import {
  address,
  cart,
  createDb,
  customer,
  customerAddress,
  customerOtp,
  customerSession,
  order,
  type StoreTx,
  store,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import type { NotificationChannel } from '@commerce/notifications'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOGIN_CODE_MAX_ATTEMPTS } from '../accounts/auth'
import {
  CHECKOUT_CODE_RESEND_MS,
  requestPhoneLoginCode,
  verifyPhoneLoginCode,
} from '../accounts/otp'
import { encryptCustomerPhone } from '../customers/phone-crypto'
import { anonymiseCustomer } from '../privacy/anonymise'
import {
  checkoutCodeMethods,
  checkoutCodeReadiness,
  forgetCheckoutPhone,
  requestCheckoutCode,
  verifiedCheckoutPhone,
  verifyCheckoutCode,
} from './phone-code'
import { parseCheckoutSettings } from './settings'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const SECRET = 'test-only-settings-secret-value'
const NOW = new Date('2026-12-19T10:00:00Z')
const PHONE = '9876543210'
const later = (ms: number) => new Date(NOW.getTime() + ms)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})
beforeEach(async () => {
  await resetDb(owner)
})

const run = <T>(storeId: string, fn: (ctx: { storeId: string; tx: StoreTx }) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx }))

async function makeStore(slug = 'waimers'): Promise<string> {
  const [s] = await owner.insert(store).values({ slug, name: slug }).returning()
  return s?.id as string
}
async function makeCart(storeId: string): Promise<string> {
  const [c] = await owner.insert(cart).values({ storeId }).returning()
  return c?.id as string
}
let number = 1000
async function makeOrder(
  storeId: string,
  over: {
    line1?: string
    phone?: string
    email?: string | null
    customerId?: string
    placedAt?: Date
    status?: 'open' | 'draft'
    country?: string
  } = {},
) {
  const [a] = await owner
    .insert(address)
    .values({
      storeId,
      name: 'Riya Sharma',
      line1: over.line1 ?? '14, 2nd Cross',
      line2: 'Indiranagar',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560038',
      country: over.country ?? 'IN',
      phone: over.phone ?? PHONE,
    })
    .returning()
  await owner.insert(order).values({
    storeId,
    number: ++number,
    customerId: over.customerId ?? null,
    email: over.email === undefined ? 'riya@example.com' : over.email,
    phone: over.phone ?? PHONE,
    shippingAddressId: a?.id as string,
    subtotalPaise: 1,
    totalPaise: 1,
    paymentMethod: 'cod',
    status: over.status ?? 'open',
    placedAt: over.placedAt ?? later(-86_400_000),
  })
}
async function makeCustomer(storeId: string, email: string | null, verified: boolean) {
  const p = encryptCustomerPhone(PHONE, SECRET)
  const [c] = await owner
    .insert(customer)
    .values({
      storeId,
      email,
      phone: p.cipher,
      phoneIndex: p.index,
      phoneVerifiedAt: verified ? NOW : null,
    })
    .returning()
  return c?.id as string
}

const ask = async (storeId: string, cartId: string, phone = PHONE, now = NOW) => {
  const r = await run(storeId, (ctx) =>
    requestCheckoutCode(ctx, { cartId, phone, method: 'whatsapp' }, now),
  )
  if (!r.ok) throw new Error(r.reason)
  return r.code
}
const check = (storeId: string, cartId: string, code: string, phone = PHONE, now = NOW) =>
  run(storeId, (ctx) => verifyCheckoutCode(ctx, { cartId, phone, code }, SECRET, now))
const reload = (storeId: string, cartId: string, now = NOW) =>
  run(storeId, (ctx) => verifiedCheckoutPhone(ctx, cartId, SECRET, now))
const other = (code: string) => (code === '111111' ? '222222' : '111111')

describe('the right code', () => {
  it('fills in the newest order for the number, and signs nobody in', async () => {
    const storeId = await makeStore()
    const cartId = await makeCart(storeId)
    await makeOrder(storeId, { line1: 'Old house', placedAt: later(-9e8) })
    await makeOrder(storeId, { phone: '+91 98765 43210' })
    await makeOrder(storeId, { line1: 'Never placed', status: 'draft', placedAt: NOW })
    await makeOrder(storeId, { line1: 'Dubai', country: 'AE', placedAt: NOW })
    const code = await ask(storeId, cartId, '+91 98765-43210')
    expect(await check(storeId, cartId, code)).toEqual({
      ok: true,
      mobile: PHONE,
      saved: {
        name: 'Riya Sharma',
        line1: '14, 2nd Cross',
        line2: 'Indiranagar',
        city: 'Bengaluru',
        stateCode: 'KA',
        pincode: '560038',
        email: 'riya@example.com',
      },
    })
    expect(await owner.select().from(customerSession)).toHaveLength(0)
    expect(await owner.select().from(customer)).toHaveLength(0)
  })

  it('works once', async () => {
    const storeId = await makeStore()
    const cartId = await makeCart(storeId)
    const code = await ask(storeId, cartId)
    expect((await check(storeId, cartId, code)).ok).toBe(true)
    expect(await check(storeId, cartId, code)).toEqual({ ok: false, reason: 'invalid' })
  })

  it('only answers one of two checks sent together', async () => {
    const storeId = await makeStore()
    const cartId = await makeCart(storeId)
    const code = await ask(storeId, cartId)
    const both = await Promise.all([1, 2, 3].map(() => check(storeId, cartId, code)))
    expect(both.filter((r) => r.ok)).toHaveLength(1)
  })
})

describe('who gets nothing', () => {
  it('refuses a wrong code, an expired one, and locks after five', async () => {
    const storeId = await makeStore()
    const cartId = await makeCart(storeId)
    await makeOrder(storeId)
    const code = await ask(storeId, cartId)
    expect(await check(storeId, cartId, code, PHONE, later(10 * 60_000))).toEqual({
      ok: false,
      reason: 'expired',
    })
    for (let i = 1; i < LOGIN_CODE_MAX_ATTEMPTS; i++) {
      expect(await check(storeId, cartId, other(code))).toEqual({ ok: false, reason: 'invalid' })
    }
    expect(await check(storeId, cartId, other(code))).toEqual({ ok: false, reason: 'locked' })
    expect(await check(storeId, cartId, code)).toEqual({ ok: false, reason: 'locked' })
    // A new cart gives no fresh guesses.
    const second = await makeCart(storeId)
    expect(
      await run(storeId, (ctx) =>
        requestCheckoutCode(
          ctx,
          { cartId: second, phone: PHONE, method: 'sms' },
          later(5 * 60_000),
        ),
      ),
    ).toEqual({ ok: false, reason: 'locked' })
    expect(await reload(storeId, cartId)).toBeNull()
  })

  it('never takes a sign-in code, nor signs in with its own', async () => {
    const storeId = await makeStore()
    const cartId = await makeCart(storeId)
    await makeOrder(storeId)
    const login = await run(storeId, (ctx) => requestPhoneLoginCode(ctx, PHONE, 'sms', NOW))
    if (!login.ok) throw new Error(login.reason)
    expect((await check(storeId, cartId, login.code)).ok).toBe(false)
    let code = await ask(storeId, cartId)
    let wait = 0
    while (code === login.code) {
      wait += CHECKOUT_CODE_RESEND_MS
      code = await ask(storeId, cartId, PHONE, later(wait))
    }
    expect((await check(storeId, cartId, login.code)).ok).toBe(false)
    const signIn = await run(storeId, (ctx) => verifyPhoneLoginCode(ctx, PHONE, code, SECRET, NOW))
    expect(signIn.ok).toBe(false)
    expect((await check(storeId, cartId, code, PHONE, later(wait))).ok).toBe(true)
  })

  it('refuses the code on another cart, another store and for another number', async () => {
    const storeId = await makeStore()
    const cartId = await makeCart(storeId)
    await makeOrder(storeId)
    const elsewhere = await makeStore('other')
    const theirCart = await makeCart(elsewhere)
    const secondCart = await makeCart(storeId)
    const code = await ask(storeId, cartId)
    expect((await check(storeId, secondCart, code)).ok).toBe(false)
    expect((await check(elsewhere, theirCart, code)).ok).toBe(false)
    expect((await check(elsewhere, cartId, code)).ok).toBe(false)
    expect((await check(storeId, cartId, code, '9876543211')).ok).toBe(false)
    expect((await check(storeId, cartId, code)).ok).toBe(true)
    expect(await reload(storeId, secondCart)).toBeNull()
    expect(await reload(elsewhere, cartId)).toBeNull()
  })

  it('never shows an order of another store, nor a number abroad with the same ending', async () => {
    const storeId = await makeStore()
    const cartId = await makeCart(storeId)
    await makeOrder(await makeStore('other'))
    await makeOrder(storeId, { phone: `+1${PHONE}` })
    expect(await check(storeId, cartId, await ask(storeId, cartId))).toMatchObject({
      ok: true,
      saved: null,
    })
  })

  it('answers the same for a number it knows and one it does not', async () => {
    const storeId = await makeStore()
    await makeOrder(storeId)
    const shape = async (phone: string) => {
      const cartId = await makeCart(storeId)
      const asked = await run(storeId, (ctx) =>
        requestCheckoutCode(ctx, { cartId, phone, method: 'whatsapp' }, NOW),
      )
      if (!asked.ok) throw new Error(asked.reason)
      const again = await run(storeId, (ctx) =>
        requestCheckoutCode(ctx, { cartId, phone, method: 'sms' }, NOW),
      )
      const wrong = await check(storeId, cartId, other(asked.code), phone)
      return { keys: Object.keys(asked), again, wrong }
    }
    expect(await shape('9000000001')).toEqual(await shape(PHONE))
  })

  it('never shows an erased customer, and their pending code goes too', async () => {
    const storeId = await makeStore()
    const cartId = await makeCart(storeId)
    const customerId = await makeCustomer(storeId, 'riya@example.com', true)
    await makeOrder(storeId, { customerId })
    const code = await ask(storeId, cartId)
    await run(storeId, (ctx) =>
      anonymiseCustomer(ctx, { customerId, actor: { type: 'staff', id: 'u' }, secret: SECRET }),
    )
    expect(await owner.select().from(customerOtp)).toHaveLength(0)
    expect((await check(storeId, cartId, code)).ok).toBe(false)
    // Even if an order kept the number, an erased customer's order never answers.
    await makeOrder(storeId, { customerId })
    const next = await ask(storeId, cartId)
    expect(await check(storeId, cartId, next)).toMatchObject({ ok: true, saved: null })
  })

  it('uses a saved address only of a customer whose number was proven', async () => {
    const storeId = await makeStore()
    const customerId = await makeCustomer(storeId, 'victim@example.com', false)
    await owner.insert(customerAddress).values({
      storeId,
      customerId,
      name: 'Victim',
      line1: 'Private',
      city: 'Pune',
      stateCode: 'MH',
      pincode: '411001',
      phone: '9111111111',
    })
    const first = await makeCart(storeId)
    expect(await check(storeId, first, await ask(storeId, first))).toMatchObject({ saved: null })
    await owner.update(customer).set({ phoneVerifiedAt: NOW }).where(eq(customer.id, customerId))
    expect(await reload(storeId, first)).toMatchObject({
      saved: { line1: 'Private', email: 'victim@example.com' },
    })
  })
})

describe('what the cart remembers', () => {
  it('gives a reload the address for an hour, and forgets it with the number', async () => {
    const storeId = await makeStore()
    const cartId = await makeCart(storeId)
    await makeOrder(storeId)
    await check(storeId, cartId, await ask(storeId, cartId))
    expect(await reload(storeId, cartId)).toMatchObject({
      mobile: PHONE,
      saved: { pincode: '560038' },
    })
    expect(await reload(storeId, cartId, later(60 * 60_000 + 1))).toBeNull()
    // Another number typed into the contact.
    await owner.update(cart).set({ phone: '9876543211' }).where(eq(cart.id, cartId))
    expect(await reload(storeId, cartId)).toBeNull()
    await owner
      .update(cart)
      .set({ phone: `+91${PHONE}` })
      .where(eq(cart.id, cartId))
    expect(await reload(storeId, cartId)).not.toBeNull()
    await run(storeId, (ctx) => forgetCheckoutPhone(ctx, cartId))
    expect(await reload(storeId, cartId)).toBeNull()
  })

  it('forgets the checked number when a code is asked for again', async () => {
    const storeId = await makeStore()
    const cartId = await makeCart(storeId)
    await makeOrder(storeId)
    await check(storeId, cartId, await ask(storeId, cartId))
    await ask(storeId, cartId, '9876543211')
    expect(await reload(storeId, cartId)).toBeNull()
  })
})

describe('asking again', () => {
  it('waits 20 seconds, then a new code replaces the old one', async () => {
    const storeId = await makeStore()
    const cartId = await makeCart(storeId)
    const first = await ask(storeId, cartId)
    const soon = await run(storeId, (ctx) =>
      requestCheckoutCode(
        ctx,
        { cartId, phone: PHONE, method: 'sms' },
        later(CHECKOUT_CODE_RESEND_MS - 1),
      ),
    )
    expect(soon).toEqual({ ok: false, reason: 'too_soon' })
    const second = await ask(storeId, cartId, PHONE, later(CHECKOUT_CODE_RESEND_MS))
    if (first !== second) expect((await check(storeId, cartId, first)).ok).toBe(false)
    expect((await check(storeId, cartId, second)).ok).toBe(true)
  })

  it('refuses what is not an Indian mobile', async () => {
    const storeId = await makeStore()
    const cartId = await makeCart(storeId)
    for (const phone of ['12345', '+971501234567', null]) {
      expect(
        await run(storeId, (ctx) => requestCheckoutCode(ctx, { cartId, phone, method: 'sms' })),
      ).toEqual({ ok: false, reason: 'invalid_phone' })
    }
  })
})

describe('whether the store can send codes', () => {
  const channel = (over: Partial<NotificationChannel>): NotificationChannel => ({
    id: 'whatsapp',
    label: 'WhatsApp',
    requires: 'phone',
    medium: 'whatsapp',
    send: async () => ({ ok: true, providerRef: 'x' }),
    ...over,
  })
  const templates = (status: string, language = 'en') =>
    vi.fn(async () => [{ name: 'login_code', language, status, category: 'AUTHENTICATION' }])
  const ready = (storeId: string, channels: NotificationChannel[], extra = {}) =>
    run(storeId, (ctx) =>
      checkoutCodeReadiness(ctx, {
        registry: undefined as never,
        settingsSecret: SECRET,
        allowDevChannels: false,
        channels,
        ...extra,
      }),
    )

  it('needs the approved template in the store language, or an SMS app', async () => {
    const storeId = await makeStore()
    expect(checkoutCodeMethods(await ready(storeId, []))).toEqual([])
    for (const [status, language] of [
      ['PENDING', 'en'],
      ['APPROVED', 'hi'],
    ] as const) {
      const r = await ready(await makeStore(status), [
        channel({ templateStatuses: templates(status, language) }),
      ])
      expect(r).toEqual({ whatsapp: 'no_template', sms: false })
      expect(checkoutCodeMethods(r)).toEqual([])
    }
    const both = await ready(storeId, [
      channel({ templateStatuses: templates('APPROVED') }),
      channel({ id: 'msg91', medium: 'sms' }),
    ])
    expect(checkoutCodeMethods(both)).toEqual(['whatsapp', 'sms'])
  })

  it('never counts the development SMS log on a live shop', async () => {
    const storeId = await makeStore()
    expect(await ready(storeId, [channel({ id: 'log-sms', medium: 'sms' })])).toEqual({
      whatsapp: 'not_connected',
      sms: false,
    })
  })

  it('remembers the answer, asks afresh when told, and never waits on a slow Meta', async () => {
    const storeId = await makeStore()
    const ask = templates('APPROVED')
    const channels = [channel({ templateStatuses: ask })]
    await ready(storeId, channels)
    await ready(storeId, channels)
    expect(ask).toHaveBeenCalledTimes(1)
    await ready(storeId, channels, { fresh: true })
    expect(ask).toHaveBeenCalledTimes(2)
    const slow = [channel({ templateStatuses: () => new Promise(() => {}) })]
    expect((await ready(await makeStore('slow'), slow, { waitMs: 20 })).whatsapp).toBe(
      'no_template',
    )
    const down = [channel({ templateStatuses: () => Promise.reject(new Error('down')) })]
    expect((await ready(await makeStore('down'), down)).whatsapp).toBe('no_template')
  })
})

describe('the switch', () => {
  it('is off until a merchant turns it on', () => {
    expect(parseCheckoutSettings(null).phoneCode).toBe(false)
    expect(parseCheckoutSettings({ checkout: { email: 'optional' } }).phoneCode).toBe(false)
    expect(parseCheckoutSettings({ checkout: { phoneCode: true } }).phoneCode).toBe(true)
  })
})
