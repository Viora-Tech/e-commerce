/**
 * Checkout steps before the order: the TypeScript core and the Rust server on two carts of the
 * same fresh fixture in the TEST database, answers and rows compared after every step.
 *
 * - `captureContactAction` (`captureCartContact`): email / phone / name, blanks, spaces, a closed
 *   cart, a Buy it now cart, no cart, a field that is not text.
 * - `checkoutGstAction` (`previewCartGst`): mixed GST rates (store default, product, variant
 *   override), untaxed and gift card lines, same state / other state / unknown, a discount
 *   spread over the lines, the composition scheme, a store address that does not parse, and a
 *   few hundred random totals.
 *
 * - `checkGiftCardAction` (`findRedeemableGiftCard`): codes typed with spaces, dashes and lower
 *   case, too short, unknown, another store's, disabled, expired, empty, used up, and the 11th
 *   check in a minute.
 *
 * - The store credit the summary offers (checkout page: `customerForSession` then
 *   `storeCreditOf(...).balancePaise`): guest, junk / expired session, erased shopper, no email
 *   or phone, plain credit, dated credit before and after its day (not swept yet), spending
 *   soonest-expiring first, an expiry line already written, a debit past every lot.
 *
 * Run like cart.parity.test.ts (RS_BIN=<built storefront-rs>).
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { cart, createDb, customer, customerSession, giftCard, inventoryLevel, product, store, storeCreditEntry, variant, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { customerForSession, startCustomerSession } from '../../../../packages/core/src/accounts/auth'
import { captureCartContact } from '../../../../packages/core/src/cart/abandoned'
import { changeStoreCredit, storeCreditOf } from '../../../../packages/core/src/customers/store-credit'
import { addToCart, createCart } from '../../../../packages/core/src/cart/cart'
import { createProduct } from '../../../../packages/core/src/catalog/products'
import type { StoreContext } from '../../../../packages/core/src/context'
import { findRedeemableGiftCard, GiftCardError, issueGiftCard } from '../../../../packages/core/src/gift-cards/service'
import { previewCartGst } from '../../../../packages/core/src/tax/cart-gst'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const PORT = Number(process.env.RS_PORT ?? 4630)
const BASE = `http://127.0.0.1:${PORT}/rs/actions`
const SECRET = 'rs-parity-secret-not-real'

let rust: ChildProcess | null = null
const tally = { steps: 0, rows: 0, answers: 0, fallbacks: 0, mismatches: 0 }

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
  for (let i = 0; i < 100; i++) {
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
  console.log(`CHECKOUT ACTIONS PARITY ${JSON.stringify(tally)}`)
  if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `TALLY checkout ${JSON.stringify(tally)}\n`)
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

const inStore = <T>(storeId: string, fn: (ctx: StoreContext) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx }))

async function seed(storeFields: Partial<typeof store.$inferInsert> = {}) {
  const [s] = await owner
    .insert(store)
    .values({ slug: 'rs', name: 'RS', address: { state: 'Maharashtra', pincode: '400001' }, ...storeFields })
    .returning()
  const storeId = s?.id as string
  const make = async (title: string, price: number) => {
    const id = await inStore(storeId, ({ tx }) =>
      createProduct(tx, storeId, { title, status: 'active', options: [], variants: [{ optionValues: [], pricePaise: price }] }),
    )
    const [v] = await owner.select().from(variant).where(eq(variant.productId, id)).orderBy(asc(variant.position))
    await owner.insert(inventoryLevel).values({ storeId, variantId: v?.id as string, onHand: 50 }).onConflictDoNothing()
    await owner.update(inventoryLevel).set({ onHand: 50 }).where(eq(inventoryLevel.variantId, v?.id as string))
    return { productId: id, variantId: v?.id as string }
  }
  const plain = await make('Plain', 99_950) // store default rate
  const five = await make('Five', 24_900)
  await owner.update(product).set({ gstRatePercent: 5 }).where(eq(product.id, five.productId))
  const twelve = await make('Twelve', 12_345)
  await owner.update(product).set({ gstRatePercent: 5 }).where(eq(product.id, twelve.productId))
  await owner.update(variant).set({ gstRatePercent: 12 }).where(eq(variant.id, twelve.variantId))
  const untaxed = await make('Untaxed', 5_000)
  await owner.update(variant).set({ taxable: false }).where(eq(variant.id, untaxed.variantId))
  const gift = await make('Gift card', 100_000)
  await owner.update(product).set({ isGiftCard: true }).where(eq(product.id, gift.productId))
  return { storeId, plain: plain.variantId, five: five.variantId, twelve: twelve.variantId, untaxed: untaxed.variantId, gift: gift.variantId }
}
type Seed = Awaited<ReturnType<typeof seed>>

type Side = { name: 'ts' | 'rs'; cartId: string | null }
type Pair = { ts: Side; rs: Side }
const pair = (): Pair => ({ ts: { name: 'ts', cartId: null }, rs: { name: 'rs', cartId: null } })

async function fill(s: Seed, p: Pair, lines: [string, number][]) {
  for (const side of [p.ts, p.rs]) {
    side.cartId = await inStore(s.storeId, async (ctx) => {
      const id = await createCart(ctx)
      for (const [v, q] of lines) await addToCart(ctx, id, v, q, { marketId: null })
      return id
    })
  }
}

let ip = '198.51.100.1'
beforeEach(() => {
  ip = `198.51.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`
})

async function rs(s: Seed, side: Side, path: string, body: string, cookies?: string[]) {
  const jar = cookies ?? (side.cartId ? [`wc_cart=${side.cartId}`] : [])
  const res = await fetch(`${BASE}/${path}`, {
    method: 'POST',
    headers: {
      'x-store-id': s.storeId,
      'cf-connecting-ip': ip,
      'content-type': 'application/json',
      ...(jar.length ? { cookie: jar.join('; ') } : {}),
    },
    body,
  })
  if (res.status === 501) tally.fallbacks++
  const text = await res.text()
  let parsed: unknown = text
  try {
    parsed = JSON.parse(text)
  } catch {}
  return { status: res.status, body: res.status === 500 ? null : parsed }
}

async function rowsOf(cartId: string | null) {
  if (!cartId) return null
  const [c] = await owner
    .select({ status: cart.status, email: cart.email, phone: cart.phone, customerName: cart.customerName })
    .from(cart)
    .where(eq(cart.id, cartId))
  tally.rows++
  return c
}

async function step(label: string, p: Pair, tsRun: () => Promise<unknown>, rsRun: () => Promise<unknown>) {
  const a = await tsRun()
  const b = await rsRun()
  tally.steps++
  tally.answers++
  const ra = await rowsOf(p.ts.cartId)
  const rb = await rowsOf(p.rs.cartId)
  if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `${JSON.stringify({ label, ts: a, rs: b })}\n`)
  try {
    expect({ answer: b, rows: rb }, label).toEqual({ answer: a, rows: ra })
  } catch (e) {
    tally.mismatches++
    throw e
  }
}

type Contact = Record<string, unknown>

/** `captureContactAction`: nothing back; a non-text field throws (500). */
async function tsContact(s: Seed, cartId: string | null, contact: Contact) {
  if (!cartId) return { status: 200, body: {} }
  try {
    await inStore(s.storeId, (ctx) => captureCartContact(ctx, cartId, contact as never))
    return { status: 200, body: {} }
  } catch {
    return { status: 500, body: null }
  }
}

const contact = (s: Seed, p: Pair, c: Contact, label = `contact ${JSON.stringify(c)}`) =>
  step(label, p, () => tsContact(s, p.ts.cartId, c), () => rs(s, p.rs, 'checkout/contact', JSON.stringify(c)))

/** `checkoutGstAction` (60 a minute per IP: these tests stay under it per IP). */
async function tsGst(s: Seed, cartId: string | null, input: Record<string, unknown>) {
  if (!cartId) return { status: 200, body: null }
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0)
  const state = typeof input.stateCode === 'string' && input.stateCode.length <= 4 ? input.stateCode : null
  const r = await inStore(s.storeId, ({ tx }) =>
    previewCartGst(tx, s.storeId, { cartId, totalPaise: num(input.totalPaise), reductionPaise: num(input.reductionPaise), shipToState: state }),
  )
  return { status: 200, body: r }
}

const gst = (s: Seed, p: Pair, input: Record<string, unknown>, label = `gst ${JSON.stringify(input)}`) =>
  step(label, p, () => tsGst(s, p.ts.cartId, input), () => rs(s, p.rs, 'checkout/gst', JSON.stringify(input)))

describe('checkout contact: TS captureContactAction vs Rust', () => {
  it('saves, trims, lower-cases and clears the contact', async () => {
    const s = await seed()
    const p = pair()
    await contact(s, p, { email: 'a@b.in' }, 'no cart yet')
    await fill(s, p, [[s.plain, 1]])
    await contact(s, p, { email: '  Shopper@Example.COM ', phone: ' 9876543210 ', name: ' Asha  Rao ' })
    await contact(s, p, { email: '', phone: '   ', name: '' })
    await contact(s, p, { phone: '+91 98765 43210' })
    await contact(s, p, { email: 'x@y.in', name: null })
    await contact(s, p, {})
    await contact(s, p, { email: 'ÉLAN@Example.com', name: 'Zoë' })
    await contact(s, p, { email: 42 }, 'email not text')
    await contact(s, p, { email: 'keep@me.in', name: ['x'] }, 'name not text')
    // A converted cart keeps what it had.
    for (const side of [p.ts, p.rs]) await owner.update(cart).set({ status: 'converted' }).where(eq(cart.id, side.cartId as string))
    await contact(s, p, { email: 'late@x.in' }, 'converted cart')
  })

  it('writes to the Buy it now cart, not the shopper cart', async () => {
    const s = await seed()
    const own = pair()
    await fill(s, own, [[s.plain, 1]])
    const now = pair()
    await fill(s, now, [[s.five, 1]])
    const cookies = (side: 'ts' | 'rs') => [`wc_cart=${own[side].cartId}`, `wc_buy_now=${now[side].cartId}`]
    await step(
      'buy it now contact',
      now,
      () => tsContact(s, now.ts.cartId, { email: 'NOW@x.in' }),
      () => rs(s, now.rs, 'checkout/contact', JSON.stringify({ email: 'NOW@x.in' }), cookies('rs')),
    )
    expect(await rowsOf(own.rs.cartId)).toEqual(await rowsOf(own.ts.cartId))
    expect((await rowsOf(own.rs.cartId))?.email).toBeNull()
  })
})

describe('checkout GST: TS checkoutGstAction vs Rust', () => {
  it('mixed rates, untaxed and gift card lines, states and discounts', async () => {
    const s = await seed()
    const p = pair()
    await gst(s, p, { totalPaise: 100_000, reductionPaise: 0, stateCode: 'MH' }, 'no cart yet')
    await fill(s, p, [
      [s.plain, 2],
      [s.five, 1],
      [s.twelve, 3],
      [s.untaxed, 1],
      [s.gift, 1],
    ])
    const goods = 2 * 99_950 + 24_900 + 3 * 12_345 + 5_000 + 100_000
    for (const stateCode of ['MH', 'mh', 'KA', null, 'XX', 'Maharashtra', 'TN'])
      await gst(s, p, { totalPaise: goods, reductionPaise: 0, stateCode })
    await gst(s, p, { totalPaise: goods - 20_000, reductionPaise: 20_000, stateCode: 'MH' }, 'discount spread')
    await gst(s, p, { totalPaise: goods + 9_900, reductionPaise: 0, stateCode: 'KA' }, 'shipping on top')
    await gst(s, p, { totalPaise: goods - 20_000 + 4_900, reductionPaise: 20_000, stateCode: 'MH' }, 'both')
    await gst(s, p, { totalPaise: 12.5, reductionPaise: 2.5, stateCode: 'MH' }, 'halves round')
    await gst(s, p, { totalPaise: -5, reductionPaise: -1, stateCode: 'MH' }, 'negative')
    await gst(s, p, { totalPaise: 'x', reductionPaise: null, stateCode: 5 }, 'junk input')
    await gst(s, p, { totalPaise: goods, reductionPaise: goods * 2, stateCode: 'MH' }, 'reduction above goods')
    await gst(s, p, { totalPaise: 0, reductionPaise: 0, stateCode: 'MH' }, 'zero')
    // A few random totals around the cart (seeded, so a failure repeats).
    let seedN = 7
    const rnd = () => {
      seedN = (seedN * 1103515245 + 12345) % 2147483648
      return seedN / 2147483648
    }
    const states = ['MH', 'KA', 'DL', null, 'Goa']
    for (let i = 0; i < 40; i++) {
      const reduction = Math.floor(rnd() * goods * 0.6)
      const extra = Math.floor(rnd() * 30_000)
      await gst(s, p, { totalPaise: goods - reduction + extra, reductionPaise: reduction, stateCode: states[i % states.length] }, `random ${i}`)
    }
    for (const side of [p.ts, p.rs]) await owner.update(cart).set({ status: 'converted' }).where(eq(cart.id, side.cartId as string))
    await gst(s, p, { totalPaise: goods, reductionPaise: 0, stateCode: 'MH' }, 'converted cart')
  })

  it('composition scheme, store rates and store addresses', async () => {
    for (const [label, fields] of [
      ['composition', { apps: { installed: [], settings: { core: { tax: { composition: true } } } } }],
      ['composition broken', { apps: { installed: [], settings: { core: { tax: { composition: 'yes' } } } } }],
      ['rate 12', { gstRatePercent: 12 }],
      ['rate 0', { gstRatePercent: 0 }],
      ['address bad pin', { address: { state: 'Maharashtra', pincode: '0123' } }],
      ['address state name', { address: { state: ' karnataka ' } }],
      ['no address', { address: null }],
    ] as const) {
      await resetDb(owner)
      const s = await seed(fields as never)
      const p = pair()
      await fill(s, p, [
        [s.plain, 1],
        [s.twelve, 2],
      ])
      const goods = 99_950 + 2 * 12_345
      for (const stateCode of ['MH', 'KA']) await gst(s, p, { totalPaise: goods, reductionPaise: 1_000, stateCode }, `${label} ${stateCode}`)
    }
  })

  it('an empty cart and the per-IP limit', async () => {
    const s = await seed()
    const p = pair()
    await fill(s, p, [])
    await gst(s, p, { totalPaise: 1_000, reductionPaise: 0, stateCode: 'MH' }, 'empty cart')
    await fill(s, p, [[s.plain, 1]])
    // 60 a minute per IP: the 61st is null on both (Next counts in Dragonfly, Rust in memory).
    let tries = 1
    const model = async (n: number) => (n > 60 ? { status: 200, body: null } : tsGst(s, p.ts.cartId, { totalPaise: 99_950, reductionPaise: 0, stateCode: 'MH' }))
    while (tries < 62) {
      tries++
      const n = tries
      await step(`limit try ${n}`, p, () => model(n), () => rs(s, p.rs, 'checkout/gst', JSON.stringify({ totalPaise: 99_950, reductionPaise: 0, stateCode: 'MH' })))
    }
  })
})

/** `checkGiftCardAction` with the TS limiter model (10 a minute per IP). */
const giftTries = new Map<string, number>()
async function tsGift(s: Seed, code: unknown) {
  const n = (giftTries.get(ip) ?? 0) + 1
  giftTries.set(ip, n)
  if (n > 10) return { status: 200, body: { ok: false, reason: 'rate_limited' } }
  if (typeof code !== 'string') return { status: 500, body: null }
  try {
    const card = await inStore(s.storeId, (ctx) => findRedeemableGiftCard(ctx, code))
    return { status: 200, body: { ok: true, card: { code, lastCharacters: card.lastCharacters, balancePaise: card.balancePaise } } }
  } catch (err) {
    if (err instanceof GiftCardError) return { status: 200, body: { ok: false, reason: err.reason } }
    throw err
  }
}

/** A made-up key for the stored code copy (never a real secret). */
const CARD_SECRET = 'a'.repeat(64)

describe('checkout gift card check: TS checkGiftCardAction vs Rust', () => {
  it('every reason a card is refused, and the balance of a good one', async () => {
    const s = await seed({ timezone: 'Asia/Kolkata' })
    const other = await owner.insert(store).values({ slug: 'other', name: 'Other' }).returning()
    const issue = (storeId: string, code: string, fields: Record<string, unknown> = {}) =>
      inStore(storeId, (ctx) => issueGiftCard(ctx, { valuePaise: 50_000, code, ...fields }, CARD_SECRET))
    await issue(s.storeId, 'GOODCARD1234')
    await issue(s.storeId, 'NEXTYEAR2027', { expiresOn: '2099-12-31' })
    await issue(s.storeId, 'TODAYSCARD01', { expiresOn: new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10) } /* today in IST */)
    const old = await issue(s.storeId, 'OLDCARD12345')
    await owner.update(giftCard).set({ expiresOn: '2020-01-01' }).where(eq(giftCard.id, old?.card.id as string))
    const yesterday = await issue(s.storeId, 'YESTERDAY123')
    const ist = (d: number) => new Date(Date.now() + 5.5 * 3_600_000 + d).toISOString().slice(0, 10)
    await owner.update(giftCard).set({ expiresOn: ist(-86_400_000) }).where(eq(giftCard.id, yesterday?.card.id as string))
    const off = await issue(s.storeId, 'DISABLED1234')
    await owner.update(giftCard).set({ disabledAt: new Date() }).where(eq(giftCard.id, off?.card.id as string))
    const empty = await issue(s.storeId, 'EMPTYCARD123')
    await owner.update(giftCard).set({ balancePaise: 0 }).where(eq(giftCard.id, empty?.card.id as string))
    const used = await issue(s.storeId, 'USEDUPCARD12', { })
    await owner.update(giftCard).set({ usageLimit: 2, useCount: 2 }).where(eq(giftCard.id, used?.card.id as string))
    const once = await issue(s.storeId, 'ONEMOREUSE12')
    await owner.update(giftCard).set({ usageLimit: 2, useCount: 1 }).where(eq(giftCard.id, once?.card.id as string))
    await issue(other[0]?.id as string, 'ELSEWHERE123')
    const p = pair()
    const check = (code: unknown, label = `gift ${JSON.stringify(code)}`) =>
      step(label, p, () => tsGift(s, code), () => rs(s, p.rs, 'checkout/gift-card', JSON.stringify({ code })))
    const codes: unknown[] = [
      'GOODCARD1234',
      ' good-card 1234 ',
      'goodcard1234',
      'GOODCARD',
      'SHORT12',
      'NEXTYEAR2027',
      'TODAYSCARD01',
      'OLDCARD12345',
      'YESTERDAY123',
      'DISABLED1234',
    ]
    for (const c of codes) await check(c)
    ip = `198.51.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`
    for (const c of ['EMPTYCARD123', 'USEDUPCARD12', 'ONEMOREUSE12', 'ELSEWHERE123', 'NOSUCHCARD99', 'ÉGOODCARD1234', 12, null]) await check(c)
    // 11th check from one IP in a minute: refused before the code is read.
    for (let i = 0; i < 3; i++) await check('GOODCARD1234', `gift limit ${i}`)
  })
})

/** The checkout page's store credit: the session's shopper and their spendable balance. */
async function tsCredit(s: Seed, token: string | null) {
  const bal = await inStore(s.storeId, async (ctx) => {
    const me = await customerForSession(ctx, token, SECRET)
    return me ? (await storeCreditOf(ctx, me.id, 1)).balancePaise : 0
  })
  return { status: 200, body: { balancePaise: bal } }
}

describe('checkout store credit: TS checkout page vs Rust', () => {
  it('guests, sessions, dated credit and spending order', async () => {
    const s = await seed({ timezone: 'Asia/Kolkata' })
    const p = pair()
    const [c] = await owner.insert(customer).values({ storeId: s.storeId, email: 'credit@x.in' }).returning()
    const cid = c?.id as string
    const { token } = await inStore(s.storeId, (ctx) => startCustomerSession(ctx, cid))
    const check = (label: string, t: string | null) =>
      step(label, p, () => tsCredit(s, t), () => rs(s, p.rs, 'checkout/store-credit', '{}', t ? [`wc_customer=${t}`] : []))
    const change = (amountPaise: number, kind: string, expiresAt?: Date) =>
      inStore(s.storeId, (ctx) => changeStoreCredit(ctx, { customerId: cid, amountPaise, kind: kind as never, reason: 'test', expiresAt }))
    await check('guest', null)
    await check('junk token', 'not a token!')
    await check('unknown token', 'A'.repeat(43))
    await check('no account yet', token)
    await change(50_000, 'adjustment')
    await check('plain credit', token)
    const soon = await change(20_000, 'adjustment', new Date(Date.now() + 86_400_000))
    const later = await change(10_000, 'adjustment', new Date(Date.now() + 5 * 86_400_000))
    await check('dated credit', token)
    await change(-25_000, 'payment')
    await check('spent soonest first', token)
    // The soon credit's day passes before the sweep: readers leave it out.
    await owner.update(storeCreditEntry).set({ expiresAt: new Date(Date.now() - 60_000) }).where(eq(storeCreditEntry.id, soon.entryId))
    await check('due, not swept', token)
    await owner.update(storeCreditEntry).set({ expiresAt: new Date(Date.now() - 120_000) }).where(eq(storeCreditEntry.id, later.entryId))
    await check('both due', token)
    // A change writes the expiry lines first, then the balance reads clean.
    await change(5_000, 'adjustment')
    await check('expiry written by a change', token)
    await change(-30_000, 'payment')
    await check('spent to the last of it', token)
    await owner.update(customer).set({ email: null, phone: null }).where(eq(customer.id, cid))
    await check('no email or phone', token)
    await owner.update(customer).set({ phone: '9876543210' }).where(eq(customer.id, cid))
    await check('phone only', token)
    await owner.update(customerSession).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(customerSession.customerId, cid))
    await check('expired session', token)
    const fresh = await inStore(s.storeId, (ctx) => startCustomerSession(ctx, cid))
    await check('new session', fresh.token)
    await owner.update(customer).set({ anonymisedAt: new Date() }).where(eq(customer.id, cid))
    await check('erased shopper', fresh.token)
  })
})
