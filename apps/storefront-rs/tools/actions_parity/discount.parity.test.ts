/**
 * Discount and visitor-cookie parity: the same shopper actions through the TypeScript core and
 * through the Rust server, on two carts of the same fresh fixture in the TEST database, step by
 * step, comparing both answers and both carts' rows (head incl. code, touch and visitor id, and
 * every line) after every step.
 *
 * - `applyDiscountAction` (checkDiscountCode + setCartDiscountCode) for every kind of code and
 *   refusal, on the plain cart, a Buy it now cart (`wc_buy_now`) and a branded checkout session
 *   (`wc_checkout`, signed with a test secret).
 * - `markDisplaced`: a code beside a Quantity breaks deal with a gift and an add-on, read back
 *   through `getCart` (`/cart.js`), the code removed, a combining code, a code for someone else.
 * - `addToOwnCart`'s cookies: `wc_attr` (+ `wc_ref`), `wc_vid` with and without a yes to
 *   analytics, Search & discovery "added after a click".
 *
 * Run like cart.parity.test.ts (RS_BIN=<built storefront-rs>).
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import {
  cart,
  cartLine,
  collection,
  collectionProduct,
  createDb,
  customer,
  discount,
  inventoryLevel,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { and, asc, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { addToCart, createCart, getCart } from '../../../../packages/core/src/cart/cart'
import { createProduct } from '../../../../packages/core/src/catalog/products'
import { signCheckoutSession } from '../../../../packages/core/src/checkout/handoff'
import type { StoreContext } from '../../../../packages/core/src/context'
import { recordDiscoveryAdd } from '../../../../packages/core/src/discovery/service'
import { checkDiscountCode, setCartDiscountCode } from '../../../../packages/core/src/discounts/resolve'
import {
  type Attribution,
  decodeAttribution,
  decodeReferral,
  encodeAttribution,
  withReferral,
} from '../../../../packages/core/src/marketing/attribution'
import { setCartAttribution, setCartVisitor } from '../../../../packages/core/src/marketing/sessions'
import { addTierToCart, tierLines } from '../../../../packages/core/src/quantity-breaks/cart'
import { addDealExtras } from '../../../../packages/core/src/quantity-breaks/extras-cart'
import { DealInputSchema } from '../../../../packages/core/src/quantity-breaks/schemas'
import { saveDeal } from '../../../../packages/core/src/quantity-breaks/service'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const PORT = Number(process.env.RS_PORT ?? 4630)
const BASE = `http://127.0.0.1:${PORT}/rs/actions`
/** A made-up secret for the checkout session token; the Rust server gets the same one. */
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
      // Each test is its own shopper for the per-IP limits (`cf-connecting-ip` below).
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
  console.log(`DISCOUNT ACTIONS PARITY ${JSON.stringify(tally)}`)
  if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `TALLY discount ${JSON.stringify(tally)}\n`)
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

const inStore = <T>(storeId: string, fn: (ctx: StoreContext) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx }))

// ---------- fixture ----------

async function seed() {
  const [s] = await owner
    .insert(store)
    .values({ slug: 'rs', name: 'RS', apps: { installed: ['quantity-breaks'] } })
    .returning()
  const storeId = s?.id as string
  const make = (title: string, price: number, colours: string[] = []) =>
    inStore(storeId, ({ tx }) =>
      createProduct(tx, storeId, {
        title,
        status: 'active',
        options: colours.length ? [{ name: 'Colour', values: colours.map((value) => ({ value })) }] : [],
        variants: colours.length
          ? colours.map((c) => ({ optionValues: [c], pricePaise: price }))
          : [{ optionValues: [], pricePaise: price }],
      }),
    )
  const variantsOf = (productId: string) =>
    owner.select().from(variant).where(eq(variant.productId, productId)).orderBy(asc(variant.position))
  const glass = await make('Glasspad', 99_950, ['Black', 'White'])
  const pad = await make('Pad', 249_900)
  const skates = await make('Skates', 49_900, ['Black', 'White'])
  const rest = await make('Rest', 54_900)
  const mouse = await make('Mouse', 12_345)
  const one = async (p: string) => (await variantsOf(p))[0]?.id as string
  const ids = {
    storeId,
    glassId: glass,
    glass: await one(glass),
    padId: pad,
    pad: await one(pad),
    skatesId: skates,
    black: await one(skates),
    restId: rest,
    rest: await one(rest),
    mouseId: mouse,
    mouse: await one(mouse),
  }
  for (const v of [ids.glass, ids.pad, ids.black, ids.rest, ids.mouse]) {
    await owner.insert(inventoryLevel).values({ storeId, variantId: v, onHand: 50 }).onConflictDoNothing()
    await owner.update(inventoryLevel).set({ onHand: 50 }).where(eq(inventoryLevel.variantId, v))
  }
  const [col] = await owner.insert(collection).values({ storeId, handle: 'desk', title: 'Desk' }).returning()
  await owner.insert(collectionProduct).values({ storeId, collectionId: col?.id as string, productId: pad })
  const [vip] = await owner.insert(customer).values({ storeId, email: 'vip@example.com' }).returning()
  return { ...ids, collectionId: col?.id as string, vipId: vip?.id as string }
}

type Seed = Awaited<ReturnType<typeof seed>>

const DAY = 86_400_000

/** One code or automatic discount; anything left out takes the table's default. */
async function disc(s: Seed, fields: Partial<typeof discount.$inferInsert> & { title: string; method: 'percent' | 'fixed' | 'free_shipping' }) {
  const [d] = await owner
    .insert(discount)
    .values({ storeId: s.storeId, kind: 'code', ...fields } as typeof discount.$inferInsert)
    .returning()
  return d?.id as string
}

async function seedCodes(s: Seed) {
  const all = { products: true, order: true, shipping: true }
  await disc(s, { title: 'Ten off', code: 'SAVE10', type: 'order', method: 'percent', value: 1000 })
  await disc(s, { title: 'Off', code: 'OFF', type: 'order', method: 'percent', value: 1000, status: 'disabled' })
  await disc(s, { title: 'Old', code: 'OLD', type: 'order', method: 'percent', value: 1000, endsAt: new Date(Date.now() - DAY) })
  await disc(s, { title: 'Soon', code: 'SOON', type: 'order', method: 'percent', value: 1000, startsAt: new Date(Date.now() + DAY) })
  await disc(s, { title: 'Big', code: 'BIG', type: 'order', method: 'fixed', value: 50_000, minSubtotalPaise: 10_000_000 })
  await disc(s, { title: 'Many', code: 'MANY', type: 'products', method: 'percent', value: 1000, minQuantity: 10 })
  await disc(s, { title: 'Rest only', code: 'RESTONLY', type: 'products', method: 'percent', value: 1000, appliesTo: 'products', appliesToIds: [s.restId] })
  await disc(s, { title: 'Desk', code: 'DESK', type: 'products', method: 'percent', value: 1500, appliesTo: 'collections', appliesToIds: [s.collectionId] })
  await disc(s, { title: 'Used', code: 'USED', type: 'order', method: 'percent', value: 1000, usageLimit: 1, usedCount: 1 })
  await disc(s, { title: 'First', code: 'FIRST', type: 'order', method: 'percent', value: 500, customerEligibility: 'first_time' })
  await disc(s, { title: 'Vip', code: 'VIP', type: 'order', method: 'percent', value: 500, customerEligibility: 'customers', eligibleIds: [s.vipId] })
  await disc(s, {
    title: 'Buy two',
    code: 'BXGY',
    type: 'bxgy',
    method: 'percent',
    value: 5000,
    bxgy: {
      buys: { kind: 'quantity', quantity: 2, amountPaise: 0, appliesTo: 'products', ids: [s.glassId] },
      gets: { quantity: 1, appliesTo: 'products', ids: [s.padId] },
      maxUsesPerOrder: null,
    },
  })
  await disc(s, {
    title: 'Combo',
    code: 'COMBO',
    type: 'combo',
    method: 'percent',
    value: 0,
    combos: [{ scope: 'products', items: [{ id: s.glassId, quantity: 1 }, { id: s.padId, quantity: 1 }], method: 'price', value: 300_000 }],
  })
  await disc(s, { title: 'Gift', code: 'GIFT', type: 'gift', method: 'percent', value: 10_000, appliesToIds: [s.mouseId], minSubtotalPaise: 100_000 })
  await disc(s, { title: 'Per item', code: 'PERITEM', type: 'products', method: 'fixed', value: 1_000, appliesTo: 'products', appliesToIds: [s.glassId, s.padId], productValues: { [s.glassId]: 2_500 } })
  await disc(s, { title: 'Per item none', code: 'PERNONE', type: 'products', method: 'fixed', value: 1_000, appliesTo: 'products', appliesToIds: [s.restId, s.glassId], productValues: { [s.restId]: 2_500 } })
  await disc(s, { title: 'Ship', code: 'SHIP', type: 'shipping', method: 'free_shipping', value: 0, shippingStates: ['MH'] })
  await disc(s, { title: 'Stacks', code: 'STACKS', type: 'order', method: 'percent', value: 500, combinesWith: all })
}

// ---------- the two sides ----------

type Side = { name: 'ts' | 'rs'; cartId: string | null }
type Pair = { ts: Side; rs: Side }
const pair = (): Pair => ({ ts: { name: 'ts', cartId: null }, rs: { name: 'rs', cartId: null } })

/** This test's shopper IP (a new one per test, so the per-IP limit starts empty). */
let shopperIp = '203.0.113.1'
beforeEach(() => {
  shopperIp = `198.51.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`
})

/** `APPLY_DISCOUNT_RULE` as Next applies it: 20 tries per cart (and per IP) in 10 minutes. */
const applyTries = new Map<string, number>()
function applyLimited(cartId: string): boolean {
  const hit = (k: string) => {
    const n = (applyTries.get(k) ?? 0) + 1
    applyTries.set(k, n)
    return n > 20
  }
  const byIp = hit(`ip:${shopperIp}`)
  const byCart = hit(`cart:${cartId}`)
  return byIp || byCart
}

async function rs(side: Side, s: Seed, method: string, path: string, init: { body?: string; cookies?: string[]; headers?: Record<string, string> } = {}) {
  const jar = [...(side.cartId ? [`wc_cart=${side.cartId}`] : []), ...(init.cookies ?? [])]
  const res = await fetch(`${BASE}/${path}`, {
    method,
    redirect: 'manual',
    headers: {
      'x-store-id': s.storeId,
      'cf-connecting-ip': shopperIp,
      ...(jar.length ? { cookie: jar.join('; ') } : {}),
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...init.headers,
    },
    ...(init.body !== undefined ? { body: init.body } : {}),
  })
  const set = res.headers.getSetCookie().find((c) => c.startsWith('wc_cart='))
  if (set) side.cartId = set.slice('wc_cart='.length).split(';')[0] as string
  if (res.status === 501) tally.fallbacks++
  const text = await res.text()
  let body: unknown = text
  try {
    body = JSON.parse(text)
  } catch {}
  return { status: res.status, body: res.status === 500 ? null : body }
}

/** `applyDiscountAction`'s transaction (the rate limit never trips in these few steps). */
async function tsApply(s: Seed, cartId: string | null, code: string) {
  if (!cartId) return { status: 200, body: { ok: false, reason: 'invalid' } }
  if (applyLimited(cartId)) return { status: 200, body: { ok: false, reason: 'invalid' } }
  const r = await inStore(s.storeId, async (ctx) => {
    const check = await checkDiscountCode(ctx, cartId, code)
    if (check.ok) await setCartDiscountCode(ctx, cartId, code)
    return check
  })
  return { status: 200, body: r.ok ? { ok: true } : { ok: false, reason: r.reason } }
}

const rsApply = (s: Seed, side: Side, code: string, cookies: string[] = []) =>
  rs(side, s, 'POST', 'discount/apply', { body: JSON.stringify({ code }), cookies })

/** `cartCountAction`: getCart (re-price incl. deal extras), count and total. */
async function tsCartJs(s: Seed, side: Side) {
  const id = side.cartId
  const c = id ? await inStore(s.storeId, (ctx) => getCart(ctx, id)) : null
  const open = c?.status === 'open' ? c : null
  return { status: 200, body: { item_count: open?.itemCount ?? 0, total_price: open?.subtotalPaise ?? 0, items: [] } }
}

const rsCartJs = (s: Seed, side: Side) => rs(side, s, 'GET', 'theme/cart')

/** What Next's `readAttribution` + `discoveryVisitor` would give for these cookies. */
type Cookies = { attr?: string; ref?: string; vid?: string; consent?: string; country?: string }

function cookieList(c: Cookies): string[] {
  return [
    ...(c.attr ? [`wc_attr=${c.attr}`] : []),
    ...(c.ref ? [`wc_ref=${c.ref}`] : []),
    ...(c.vid ? [`wc_vid=${c.vid}`] : []),
    ...(c.consent ? [`wc_consent=${c.consent}`] : []),
  ]
}

/** `analyticsAllowed` for these tests (store has no privacy settings: banner v1, EU asks). */
function analyticsAllowed(c: Cookies): boolean {
  const eu = c.country === 'DE'
  if (!eu) return !c.consent || c.consent.startsWith('a1')
  const m = /^a([01])m([01])\.v(\d+)\.t\d+$/.exec(c.consent ?? '')
  return Boolean(m && m[1] === '1' && Number(m[3]) >= 1)
}

/** `addLineAction` through `addToOwnCart`, with the shopper's cookies. */
async function tsAdd(s: Seed, side: Side, variantId: string, quantity: number, c: Cookies = {}) {
  const attribution = withReferral(decodeAttribution(c.attr), decodeReferral(c.ref))
  const ours = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(c.vid ?? '')
  const visitorId = ours && analyticsAllowed(c) ? (c.vid as string) : null
  side.cartId = await inStore(s.storeId, async (ctx) => {
    let id = side.cartId
    const current = id ? await getCart(ctx, id) : null
    if (!id || current?.status !== 'open') {
      id = await createCart(ctx)
      await setCartAttribution(ctx.tx, id, attribution)
      await setCartVisitor(ctx.tx, id, visitorId)
    }
    await addToCart(ctx, id, variantId, Math.max(1, quantity), { marketId: null })
    return id
  })
  if (visitorId) await inStore(s.storeId, ({ tx }) => recordDiscoveryAdd(tx, s.storeId, visitorId, variantId))
  return { status: 200, body: {} }
}

const rsAdd = (s: Seed, side: Side, variantId: string, quantity: number, c: Cookies = {}) =>
  rs(side, s, 'POST', 'cart/add-line', {
    body: JSON.stringify({ variantId, quantity }),
    cookies: cookieList(c),
    headers: c.country ? { 'cf-ipcountry': c.country } : {},
  })

// ---------- compare ----------

/** Visitor ids that stand for one another (each side has its own discovery session). */
const alias = new Map<string, string>()

async function rowsOf(cartId: string | null) {
  if (!cartId) return null
  const [c] = await owner
    .select({
      status: cart.status,
      discountCode: cart.discountCode,
      marketId: cart.marketId,
      visitorId: cart.visitorId,
      attribution: cart.attribution,
      dealGifts: cart.dealGifts,
      email: cart.email,
    })
    .from(cart)
    .where(eq(cart.id, cartId))
  const lines = await owner
    .select({
      variantId: cartLine.variantId,
      quantity: cartLine.quantity,
      unitPricePaise: cartLine.unitPricePaise,
      saleEndedFromPaise: cartLine.saleEndedFromPaise,
      dealExtra: cartLine.dealExtra,
    })
    .from(cartLine)
    .where(eq(cartLine.cartId, cartId))
  lines.sort((a, b) =>
    `${a.variantId}|${a.dealExtra?.kind ?? ''}`.localeCompare(`${b.variantId}|${b.dealExtra?.kind ?? ''}`),
  )
  tally.rows += 1 + lines.length
  if (c?.visitorId) c.visitorId = alias.get(c.visitorId) ?? c.visitorId
  return { cart: c, lines }
}

async function step(label: string, p: Pair, tsRun: () => Promise<unknown>, rsRun: () => Promise<unknown>, extra?: () => Promise<[unknown, unknown]>) {
  const a = await tsRun()
  const b = await rsRun()
  tally.steps++
  tally.answers++
  const ra = await rowsOf(p.ts.cartId)
  const rb = await rowsOf(p.rs.cartId)
  const [xa, xb] = extra ? await extra() : [null, null]
  if (process.env.RS_PARITY_OUT) {
    appendFileSync(process.env.RS_PARITY_OUT, `${JSON.stringify({ label, ts: a, rs: b, lines: rb?.lines.length ?? 0 })}\n`)
  }
  try {
    expect({ answer: b, rows: rb, extra: xb }, label).toEqual({ answer: a, rows: ra, extra: xa })
  } catch (e) {
    tally.mismatches++
    throw e
  }
}

const apply = (s: Seed, p: Pair, code: string) =>
  step(`apply ${code}`, p, () => tsApply(s, p.ts.cartId, code), () => rsApply(s, p.rs, code))
const cartJs = (s: Seed, p: Pair, label = 'cart.js') => step(label, p, () => tsCartJs(s, p.ts), () => rsCartJs(s, p.rs))
const add = (s: Seed, p: Pair, v: string, q: number, label = `add ${q}`) =>
  step(label, p, () => tsAdd(s, p.ts, v, q), () => rsAdd(s, p.rs, v, q))

/** Both carts get the same lines through TS (set-up, not compared). */
async function fill(s: Seed, p: Pair, lines: [string, number][]) {
  for (const side of [p.ts, p.rs]) {
    side.cartId = await inStore(s.storeId, async (ctx) => {
      const id = await createCart(ctx)
      for (const [v, q] of lines) await addToCart(ctx, id, v, q, { marketId: null })
      return id
    })
  }
}

// ---------- scenarios ----------

describe('discount codes: TS applyDiscountAction vs Rust', () => {
  it('every kind of code and refusal on the shopper cart', async () => {
    const s = await seed()
    await seedCodes(s)
    const p = pair()
    await apply(s, p, 'SAVE10') // no cart yet
    await fill(s, p, [
      [s.glass, 2],
      [s.pad, 1],
    ])
    for (const code of [
      'nope',
      ' save10 ',
      'OFF',
      'OLD',
      'SOON',
      'BIG',
      'MANY',
      'RESTONLY',
      'DESK',
      'USED',
      'FIRST',
      'VIP',
      'BXGY',
      'COMBO',
      'GIFT',
      'PERITEM',
      'PERNONE',
      'SHIP',
      'stacks',
    ]) {
      await apply(s, p, code)
    }
    await add(s, p, s.mouse, 1, 'gift product in the cart')
    // The 21st try on one cart in 10 minutes is refused like an unknown code, even a good one.
    await apply(s, p, 'GIFT')
    // A fresh cart from another address (this one has used its 20 tries too).
    shopperIp = '192.0.2.77'
    const q = pair()
    await fill(s, q, [
      [s.glass, 12],
      [s.mouse, 1],
    ])
    await apply(s, q, 'GIFT')
    await apply(s, q, 'MANY')
  })

  it('Buy it now and the branded checkout session carts', async () => {
    const s = await seed()
    await seedCodes(s)
    const p = pair()
    await fill(s, p, [[s.glass, 1]])
    // Buy it now: the code goes on the Buy it now cart, never the shopper's own cart.
    const own = pair()
    await fill(s, own, [[s.pad, 1]])
    const buyNow = async (side: 'ts' | 'rs') => {
      const now = p[side].cartId as string
      if (side === 'ts') return tsApply(s, now, 'SAVE10')
      return rs(own.rs, s, 'POST', 'discount/apply', { body: JSON.stringify({ code: 'SAVE10' }), cookies: [`wc_buy_now=${now}`] })
    }
    await step('apply on Buy it now', p, () => buyNow('ts'), () => buyNow('rs'))
    await step('own cart untouched', own, async () => ({}), async () => ({}))
    // Checkout session: signed {store, cart}; the cart cookie is absent on that origin.
    const session = async (side: 'ts' | 'rs', code: string) => {
      const id = p[side].cartId as string
      if (side === 'ts') return tsApply(s, id, code)
      const token = signCheckoutSession({ storeId: s.storeId, cartId: id, customerId: null }, SECRET)
      return rs({ name: 'rs', cartId: null }, s, 'POST', 'discount/apply', { body: JSON.stringify({ code }), cookies: [`wc_checkout=${token}`] })
    }
    await step('apply in checkout session', p, () => session('ts', 'DESK'), () => session('rs', 'DESK'))
    await step('apply in checkout session', p, () => session('ts', 'STACKS'), () => session('rs', 'STACKS'))
    // A forged session falls through to the (absent) cart cookie: no cart, invalid.
    const forged = await rs({ name: 'rs', cartId: null }, s, 'POST', 'discount/apply', {
      body: JSON.stringify({ code: 'SAVE10' }),
      cookies: [`wc_checkout=${s.storeId}.${p.rs.cartId}.-.9999999999999.bad`],
    })
    expect(forged).toEqual({ status: 200, body: { ok: false, reason: 'invalid' } })
    // Removing the code on the Buy it now cart.
    await step(
      'remove on Buy it now',
      p,
      async () => {
        await inStore(s.storeId, (ctx) => setCartDiscountCode(ctx, p.ts.cartId as string, null))
        return { status: 200, body: {} }
      },
      () => rs(own.rs, s, 'POST', 'discount/remove', { cookies: [`wc_buy_now=${p.rs.cartId}`] }),
    )
  })
})

describe('markDisplaced: a code beside a Quantity breaks deal', () => {
  it('a code that does not combine takes the deal place; removing it brings the gift back', async () => {
    const s = await seed()
    await seedCodes(s)
    const deal = DealInputSchema.parse({
      name: 'QB',
      title: 'Bundle',
      appliesTo: 'products',
      appliesToIds: [s.padId],
      tiers: [
        { quantity: 1, method: 'percent', value: 0 },
        { quantity: 2, method: 'percent', value: 1_000 },
        { quantity: 3, method: 'percent', value: 1_500 },
      ],
      defaultQuantity: 2,
      gift: { enabled: true, tiers: [{ quantity: 3, productId: s.skatesId, count: 1 }], showLocked: true, line: '', tag: '' },
      addon: { enabled: true, items: [{ productId: s.restId, method: 'price', value: 29_900 }], fromQuantity: null, title: 'Rest', line: '', tag: '' },
    })
    const { id: dealId } = await inStore(s.storeId, (ctx) => saveDeal(ctx, deal))
    const p = pair()
    for (const side of [p.ts, p.rs]) {
      side.cartId = await inStore(s.storeId, async (ctx) => {
        const id = await createCart(ctx)
        const lines = await tierLines(ctx, { dealId, productId: s.padId, lines: [{ variantId: s.pad, quantity: 3 }] })
        await addTierToCart(ctx, id, lines)
        await addDealExtras(ctx, id, { dealId, giftVariantId: s.black, addonVariantIds: [s.rest] })
        return id
      })
    }
    await cartJs(s, p, 'deal with gift and add-on')
    await apply(s, p, 'SAVE10')
    await cartJs(s, p, 'code displaces the deal: gift out, add-on at list price')
    await step(
      'code removed',
      p,
      async () => {
        await inStore(s.storeId, (ctx) => setCartDiscountCode(ctx, p.ts.cartId as string, null))
        return { status: 200, body: {} }
      },
      () => rs(p.rs, s, 'POST', 'discount/remove'),
    )
    await cartJs(s, p, 'gift back as picked, add-on at the deal price')
    // The deal's discount combines with order codes, and STACKS with products: both apply.
    await owner.execute(
      sql`update discount set combines_with = '{"products":true,"order":true,"shipping":true}'::jsonb where id = (select discount_id from quantity_break_deal where id = ${dealId})`,
    )
    await apply(s, p, 'STACKS')
    await cartJs(s, p, 'a combining code keeps the deal')
    // A code only for one customer, on a cart whose email is someone else: refused, deal stays.
    for (const side of [p.ts, p.rs]) {
      await owner.update(cart).set({ discountCode: 'VIP', email: 'other@example.com' }).where(eq(cart.id, side.cartId as string))
    }
    await cartJs(s, p, 'a code for someone else leaves the deal')
    for (const side of [p.ts, p.rs]) {
      await owner.update(cart).set({ email: 'VIP@example.com ' }).where(eq(cart.id, side.cartId as string))
    }
    await cartJs(s, p, 'the right customer: the code applies')
    await owner.update(discount).set({ status: 'disabled' }).where(eq(discount.code, 'VIP'))
    await cartJs(s, p, 'a disabled code never displaces')
  })
})

describe('addToOwnCart cookies: touch, visitor id, Search & discovery', () => {
  const touch = (a: Partial<Attribution> & Pick<Attribution, 'channel' | 'at'>) => encodeAttribution(a as Attribution)
  const sessionKey = (storeId: string, visitorId: string) =>
    createHash('sha256').update(`discovery:${storeId}:${visitorId}`).digest('hex').slice(0, 32)

  async function click(s: Seed, visitorId: string, productId: string, minutesAgo: number) {
    await owner.execute(
      sql`insert into discovery_event (id, store_id, session_key, source, kind, product_id, created_at)
          values (gen_random_uuid(), ${s.storeId}, ${sessionKey(s.storeId, visitorId)}, 'search', 'click', ${productId}, now() - make_interval(mins => ${minutesAgo}))`,
    )
  }
  const adds = async (s: Seed, visitorId: string) =>
    owner.execute(
      sql`select source, kind, product_id from discovery_event where session_key = ${sessionKey(s.storeId, visitorId)} and kind = 'add' order by product_id`,
    ).then((r) => (r as unknown as { rows?: unknown[] }).rows ?? r)

  it('stamps the touch and the visitor id on a new cart only, and records discovery adds', async () => {
    const s = await seed()
    const cases: [string, Cookies][] = [
      ['email touch', { attr: touch({ channel: 'email', source: 'newsletter', campaign: 'x'.repeat(250), at: '2026-12-20T10:00:00.000Z' }) }],
      ['direct touch, older referral', { attr: touch({ channel: 'direct', at: '2026-12-20T10:00:00.000Z' }), ref: 'ravi-01.1766000000' }],
      ['paid touch newer than the referral', { attr: touch({ channel: 'paid_social', at: '2026-12-24T10:00:00Z', adClick: { channel: 'paid_social', source: ' fb ', at: '2026-12-24T09:00:00Z' } } as never), ref: 'ravi.1766000000' }],
      ['referral only', { ref: 'Ravi.1766000000' }],
      ['junk touch', { attr: 'bm90IGpzb24' }],
      ['bad channel', { attr: touch({ channel: 'tv' as never, at: '2026-12-20T10:00:00Z' }) }],
      ['visitor, open region', { vid: '0190a8f2-1c2d-7e3f-8a4b-5c6d7e8f9a01' }],
      ['visitor, said no', { vid: '0190a8f2-1c2d-7e3f-8a4b-5c6d7e8f9a02', consent: 'a0m0' }],
      ['visitor, EU without an answer', { vid: '0190a8f2-1c2d-7e3f-8a4b-5c6d7e8f9a03', country: 'DE' }],
      ['visitor, EU yes', { vid: '0190a8f2-1c2d-7e3f-8a4b-5c6d7e8f9a04', country: 'DE', consent: 'a1m0.v1.t1766000000' }],
      ['not our visitor id', { vid: 'abc' }],
    ]
    for (const [label, c] of cases) {
      const p = pair()
      const vids = c.vid ? { ts: c.vid, rs: `f${c.vid.slice(1)}` } : null
      if (vids) {
        alias.set(vids.rs, vids.ts)
        await click(s, vids.ts, s.glassId, 5)
        await click(s, vids.rs, s.glassId, 5)
        await click(s, vids.ts, s.padId, 45)
        await click(s, vids.rs, s.padId, 45)
      }
      const extra = async (): Promise<[unknown, unknown]> => (vids ? [await adds(s, vids.ts), await adds(s, vids.rs)] : [null, null])
      await step(
        `${label}: new cart`,
        p,
        () => tsAdd(s, p.ts, s.glass, 1, vids ? { ...c, vid: vids.ts } : c),
        () => rsAdd(s, p.rs, s.glass, 1, vids ? { ...c, vid: vids.rs } : c),
        extra,
      )
      await step(
        `${label}: second add keeps the cart`,
        p,
        () => tsAdd(s, p.ts, s.pad, 1, vids ? { ...c, vid: vids.ts } : c),
        () => rsAdd(s, p.rs, s.pad, 1, vids ? { ...c, vid: vids.rs } : c),
        extra,
      )
    }
  })
})
