/**
 * placeOrder WRITTEN by Rust (`POST checkout/place`) against placeOrder written by TS, in the
 * TEST database only.
 *
 * Two stores seeded the same way: store A takes every cart through TS (`placeOrderAndPay`, the
 * providers are `FakePaymentProvider`s, no gateway), store B through the storefront's real backup
 * rule (`placeWithRust`, lib/storefront-rs/place-rule.ts): Rust first; a refusal or hand-back goes
 * to TS on B, Rust's committed order gets `payPlacedOrder`. After each case every row both stores
 * hold in the tables placeOrder writes is compared field by field, ids mapped from B to A
 * (locations, products, variants, discounts, rates by name; orders by number; carts by case;
 * customers by email) and other ids, times and encrypted values blanked.
 *
 * No host but this machine may be contacted (real-host-guard.ts); the run fails if one was.
 *
 * Run like the other parity tests (RS_BIN=<built storefront-rs>, TEST_WORKERS=1).
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import {
  createDb,
  discount,
  inventoryLevel,
  location,
  product,
  shippingProfile,
  shippingRate,
  shippingZone,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { asc, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { addToCart, createCart } from '../../../../packages/core/src/cart/cart'
import { createProduct } from '../../../../packages/core/src/catalog/products'
import type { StoreContext } from '../../../../packages/core/src/context'
import {
  checkCheckoutPincode,
  findPlacedForCart,
  type PlaceOrderInput,
  type PlaceOrderResult,
  payPlacedOrder,
  placeOrderAndPay,
} from '../../../../packages/core/src/order/place-order'
import { FakePaymentProvider } from '../../../../packages/core/src/providers/payment'
import { addTierToCart, tierLines } from '../../../../packages/core/src/quantity-breaks/cart'
import { DealInputSchema } from '../../../../packages/core/src/quantity-breaks/schemas'
import { saveDeal } from '../../../../packages/core/src/quantity-breaks/service'
import { planInputOf } from '../../../storefront/src/lib/storefront-rs/place-compare'
import {
  placeWithRust,
  type RustPlaced,
  type RustPlaceOutcome,
  readRustPlace,
} from '../../../storefront/src/lib/storefront-rs/place-rule'
import { contacted, installRealHostGuard } from './real-host-guard'

installRealHostGuard()
// One phone secret for both sides: TS gets it as `input.secret` (checkoutAction passes
// settingsSecret()), Rust from its env below.
process.env.SETTINGS_SECRET ||= 'rs-parity-secret-not-real'
const SECRET = process.env.SETTINGS_SECRET as string

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const PORT = Number(process.env.RS_PORT ?? 4631)
const BASE = `http://127.0.0.1:${PORT}/rs/actions`

let rust: ChildProcess | null = null
type Count = {
  cases: number
  rustPlaced: number
  rustRefused: number
  handbacks: number
  tsRefused: number
  rows: number
  mismatches: number
}
const tally: Count = {
  cases: 0,
  rustPlaced: 0,
  rustRefused: 0,
  handbacks: 0,
  tsRefused: 0,
  rows: 0,
  mismatches: 0,
}
const problems: string[] = []
const outcomes: string[] = []

beforeAll(async () => {
  const bin = process.env.RS_BIN
  if (!bin) throw new Error('RS_BIN: path to the built storefront-rs binary')
  rust = spawn(bin, [], {
    env: {
      ...process.env,
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_URL_DIRECT: process.env.DATABASE_URL,
      RS_ALLOW_UNSIGNED: '1',
      SETTINGS_SECRET: process.env.SETTINGS_SECRET,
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
  console.log(`PLACE WRITE PARITY ${JSON.stringify(tally)}`)
  for (const o of outcomes) console.log(o)
  for (const p of problems) console.log(`  ${p}`)
  if (process.env.RS_PARITY_OUT)
    appendFileSync(
      process.env.RS_PARITY_OUT,
      `TALLY place-write ${JSON.stringify(tally)}\n${outcomes.join('\n')}\n${problems.join('\n')}\n`,
    )
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

const inStore = <T>(storeId: string, fn: (ctx: StoreContext) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx }))

const COD = new FakePaymentProvider({ mode: 'capture', id: 'cod' })
const ONLINE = new FakePaymentProvider({ mode: 'capture', id: 'razorpay' })
const MANUAL = new FakePaymentProvider({ mode: 'capture', id: 'manual' })

async function seed(slug: string, storeFields: Partial<typeof store.$inferInsert> = {}) {
  const [s] = await owner
    .insert(store)
    .values({
      slug,
      name: 'RS',
      address: { state: 'Maharashtra', pincode: '400001' },
      ...storeFields,
    })
    .returning()
  const storeId = s?.id as string
  const [mumbai] = await owner
    .insert(location)
    .values({
      storeId,
      name: 'Mumbai',
      stateCode: 'MH',
      isDefault: true,
      fulfilsOnlineOrders: true,
      priority: 0,
    })
    .returning()
  const [delhi] = await owner
    .insert(location)
    .values({ storeId, name: 'Delhi', stateCode: 'DL', fulfilsOnlineOrders: true, priority: 1 })
    .returning()
  const M = mumbai?.id as string
  const D = delhi?.id as string
  const make = async (title: string, price: number, stock: [string, number][]) => {
    const id = await inStore(storeId, ({ tx }) =>
      createProduct(tx, storeId, {
        title,
        status: 'active',
        options: [],
        variants: [{ optionValues: [], pricePaise: price }],
      }),
    )
    const [v] = await owner
      .select()
      .from(variant)
      .where(eq(variant.productId, id))
      .orderBy(asc(variant.position))
    const variantId = v?.id as string
    await owner.delete(inventoryLevel).where(eq(inventoryLevel.variantId, variantId))
    for (const [loc, onHand] of stock)
      await owner.insert(inventoryLevel).values({ storeId, variantId, locationId: loc, onHand })
    return { productId: id, variantId }
  }
  const mouse = await make('Mouse', 499_900, [
    [M, 20],
    [D, 0],
  ])
  const pad = await make('Pad', 149_900, [
    [M, 0],
    [D, 10],
  ])
  await owner.update(product).set({ gstRatePercent: 12 }).where(eq(product.id, pad.productId))
  const cable = await make('Cable', 39_900, [[M, 6]])
  await owner.update(variant).set({ taxable: false }).where(eq(variant.id, cable.variantId))
  const keyboard = await make('Keyboard', 899_900, [
    [M, 1],
    [D, 1],
  ])
  await owner.update(product).set({ hsCode: '84716040' }).where(eq(product.id, keyboard.productId))
  return { storeId, M, D, mouse, pad, cable, keyboard }
}
type Seed = Awaited<ReturnType<typeof seed>>

/** Zones, a COD fee, a prepaid discount and two codes on top of `seed`. */
async function withSettings(s: Seed) {
  await owner
    .update(store)
    .set({
      payments: {
        adjustments: {
          cod: { type: 'fixed', value: 4900, label: 'COD fee' },
          razorpay: { type: 'percent', value: -200, label: 'Prepaid 2% off' },
        },
        unpaidAsDrafts: 'off',
      },
    } as Partial<typeof store.$inferInsert>)
    .where(eq(store.id, s.storeId))
  const [general] = await owner
    .insert(shippingProfile)
    .values({ storeId: s.storeId, name: 'General', isDefault: true, position: 0 })
    .returning()
  const [z] = await owner
    .insert(shippingZone)
    .values({
      storeId: s.storeId,
      profileId: general?.id as string,
      name: 'West',
      stateCodes: ['MH', 'DL'],
      position: 0,
    })
    .returning()
  await owner.insert(shippingRate).values([
    {
      storeId: s.storeId,
      zoneId: z?.id as string,
      name: 'Standard',
      pricePaise: 4900,
      codSurchargePaise: 2900,
      position: 0,
    },
    {
      storeId: s.storeId,
      zoneId: z?.id as string,
      name: 'Express',
      pricePaise: 14_900,
      position: 1,
    },
  ])
  await owner.insert(discount).values([
    {
      storeId: s.storeId,
      title: 'Save 10',
      kind: 'code',
      code: 'SAVE10',
      method: 'percent',
      value: 1000,
    },
    {
      storeId: s.storeId,
      title: 'Ship free',
      kind: 'code',
      code: 'SHIPFREE',
      method: 'free_shipping',
      value: 0,
    },
    {
      storeId: s.storeId,
      title: 'One only',
      kind: 'code',
      code: 'ONEONLY',
      method: 'percent',
      value: 500,
      usageLimit: 1,
    },
  ] as (typeof discount.$inferInsert)[])
}

const checkoutFor = (
  who: string,
  over: Partial<NonNullable<PlaceOrderInput['checkout']>> = {},
): NonNullable<PlaceOrderInput['checkout']> => ({
  email: `${who}@example.com`,
  phone: `98${[...who]
    .reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 100_000_000, 7)
    .toString()
    .padStart(8, '0')}`,
  name: 'Asha Rao',
  address: { line1: '1 Hill Road', city: 'Mumbai', stateCode: 'MH', pincode: '400 001' },
  ...over,
})

type Pair = { a: Seed; b: Seed }
type Fill = (s: Seed, ctx: StoreContext, cartId: string) => Promise<void>
const linesFill =
  (pick: (s: Seed) => [string, number][], code?: string): Fill =>
  async (s, ctx, id) => {
    for (const [v, q] of pick(s)) await addToCart(ctx, id, v, q, { marketId: null })
    if (code) await ctx.tx.execute(sql`update cart set discount_code = ${code} where id = ${id}`)
  }

/** A line put straight in the cart: the stock ran out after the shopper added it (addToCart
 * itself refuses a sold-out variant). */
const staleLineFill =
  (pick: (s: Seed) => [string, number]): Fill =>
  async (s, ctx, id) => {
    const [v, q] = pick(s)
    await ctx.tx.execute(
      sql`insert into cart_line (id, store_id, cart_id, variant_id, quantity, unit_price_paise)
          select gen_random_uuid(), store_id, ${id}, id, ${q}, price_paise from variant where id = ${v}`,
    )
  }

async function cartIn(s: Seed, fill: Fill) {
  return inStore(s.storeId, async (ctx) => {
    const id = await createCart(ctx)
    await fill(s, ctx, id)
    return id
  })
}

const errCode = (err: unknown) =>
  err instanceof Error && err.constructor.name === 'DiscountCodeRefused'
    ? 'DISCOUNT_CODE_REFUSED'
    : ((err as { code?: string }).code ?? String(err))

/** Rust's answer as the storefront reads it. */
async function askRust(storeId: string, input: PlaceOrderInput): Promise<RustPlaceOutcome> {
  const checkout = input.checkout ? await checkCheckoutPincode(storeId, input.checkout) : undefined
  const body = {
    ...planInputOf({ ...input, ...(checkout ? { checkout } : {}) }),
    deliveryEstimates: input.deliveryEstimates ?? null,
  }
  try {
    const res = await fetch(`${BASE}/checkout/place`, {
      method: 'POST',
      headers: { 'x-store-id': storeId, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return readRustPlace(res)
  } catch (err) {
    return readRustPlace(null, err)
  }
}

/** Store B: the storefront's backup rule with real pieces (no gateway: fake providers). */
async function placeB(
  storeId: string,
  input: PlaceOrderInput,
  note: string[],
  forceUnknown = false,
) {
  return placeWithRust({
    askRust: async () => {
      const got = await askRust(storeId, input)
      if (got.kind === 'placed') tally.rustPlaced++
      if (got.kind === 'refused') tally.rustRefused++
      if (got.kind === 'handback') tally.handbacks++
      note.push(
        got.kind === 'placed'
          ? 'rust placed'
          : got.kind === 'refused'
            ? `rust refused ${got.code}`
            : `rust ${got.kind} ${'reason' in got ? got.reason : ''}`,
      )
      // The answer lost on the way back (a timeout after Rust committed).
      return forceUnknown ? { kind: 'unknown', reason: 'test: answer lost' } : got
    },
    placeInTs: () => placeOrderAndPay(app, storeId, input),
    payPlaced: (placed: RustPlaced) =>
      payPlacedOrder(app, storeId, input, placed as unknown as PlaceOrderResult),
    findPlaced: async () => {
      const found = await findPlacedForCart(app, storeId, input.cartId)
      note.push(found ? 'found by cart' : 'not found')
      return found ? ({ ...found, replayed: false } as unknown as RustPlaced) : null
    },
    log: async () => {},
  })
}

// ---------- the row compare ----------

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
const TS = /^\d{4}-\d\d-\d\d[T ][\d:.]+(Z|[+-]\d\d(:\d\d)?)?$/
/** Columns whose values are made fresh each time (not decided by placeOrder's rules). */
const IGNORED: Record<string, string[]> = {
  cart: ['token', 'secret', 'recovery_token'],
  customer: ['unsubscribe_token', 'portal_token'],
}
const TABLES: { name: string; sql: string }[] = [
  { name: 'order', sql: 'select to_jsonb(t) j from "order" t where store_id = $1' },
  { name: 'order_line', sql: 'select to_jsonb(t) j from order_line t where store_id = $1' },
  {
    name: 'fulfillment_order',
    sql: 'select to_jsonb(t) j from fulfillment_order t where store_id = $1',
  },
  {
    name: 'fulfillment_order_line',
    sql: 'select to_jsonb(t) j from fulfillment_order_line t where store_id = $1',
  },
  { name: 'payment', sql: 'select to_jsonb(t) j from payment t where store_id = $1' },
  { name: 'order_note', sql: 'select to_jsonb(t) j from order_note t where store_id = $1' },
  { name: 'discount_usage', sql: 'select to_jsonb(t) j from discount_usage t where store_id = $1' },
  {
    name: 'discount',
    sql: 'select jsonb_build_object($$code$$, code, $$used$$, used_count) j from discount t where store_id = $1',
  },
  {
    name: 'outbox_event',
    sql: 'select jsonb_build_object($$type$$, type, $$payload$$, payload) j from outbox_event t where store_id = $1',
  },
  { name: 'customer', sql: 'select to_jsonb(t) j from customer t where store_id = $1' },
  { name: 'address', sql: 'select to_jsonb(t) j from address t where store_id = $1' },
  {
    name: 'inventory_level',
    sql: 'select to_jsonb(t) j from inventory_level t where store_id = $1',
  },
  { name: 'cart', sql: 'select to_jsonb(t) j from cart t where store_id = $1' },
  { name: 'cart_line', sql: 'select to_jsonb(t) j from cart_line t where store_id = $1' },
  { name: 'store_counter', sql: 'select to_jsonb(t) j from store_counter t where store_id = $1' },
  {
    name: 'marketing_consent_event',
    sql: 'select to_jsonb(t) j from marketing_consent_event t where store_id = $1',
  },
]

async function rows(q: string, storeId: string): Promise<Record<string, unknown>[]> {
  const r = await owner.$client.unsafe(q, [storeId])
  return (r as unknown as { j: Record<string, unknown> }[]).map((x) => x.j)
}

/** Ids of B mapped to A's ids, by what both stores share. */
async function idMap(p: Pair, carts: [string, string][]): Promise<Map<string, string>> {
  const m = new Map<string, string>([[p.b.storeId, p.a.storeId]])
  const pairBy = async (q: string) => {
    const a = await owner.$client.unsafe(q, [p.a.storeId])
    const b = await owner.$client.unsafe(q, [p.b.storeId])
    const byKey = new Map((a as unknown as { k: string; id: string }[]).map((r) => [r.k, r.id]))
    for (const r of b as unknown as { k: string; id: string }[]) {
      const hit = byKey.get(r.k)
      if (hit) m.set(r.id, hit)
    }
  }
  await pairBy('select name k, id from location where store_id = $1')
  await pairBy('select title k, id from product where store_id = $1')
  await pairBy(
    'select p.title || $$#$$ || v.position k, v.id from variant v join product p on p.id = v.product_id where v.store_id = $1',
  )
  await pairBy('select title k, id from discount where store_id = $1')
  await pairBy('select name k, id from shipping_rate where store_id = $1')
  await pairBy('select name k, id from shipping_zone where store_id = $1')
  await pairBy('select name k, id from shipping_profile where store_id = $1')
  await pairBy('select name k, id from quantity_break_deal where store_id = $1')
  await pairBy('select number::text k, id from "order" where store_id = $1')
  await pairBy('select coalesce(email, phone_index, phone) k, id from customer where store_id = $1')
  await pairBy(
    'select o.number || $$#$$ || pm.attempt k, pm.id from payment pm join "order" o on o.id = pm.order_id where pm.store_id = $1',
  )
  await pairBy(
    'select o.number || $$#$$ || f.position k, f.id from fulfillment_order f join "order" o on o.id = f.order_id where f.store_id = $1',
  )
  await pairBy(
    'select o.number || $$#$$ || row_number() over (partition by l.order_id order by l.id) k, l.id from order_line l join "order" o on o.id = l.order_id where l.store_id = $1',
  )
  await pairBy(
    'select v.product_id || $$#$$ || l.cart_id || $$#$$ || row_number() over (partition by l.cart_id order by l.id) k, l.id from cart_line l join variant v on v.id = l.variant_id where l.store_id = $1',
  )
  for (const [a, b] of carts) m.set(b, a)
  return m
}

function normalize(v: unknown, map: (id: string) => string): unknown {
  if (typeof v === 'string') {
    if (TS.test(v)) return '<ts>'
    if (v.startsWith('v2.')) return '<enc>'
    // FakePaymentProvider's refs count across both stores (one provider object).
    if (/^fake_\d+$/.test(v)) return '<fake>'
    return v.replace(UUID, (id) => map(id.toLowerCase()))
  }
  if (Array.isArray(v)) return v.map((x) => normalize(x, map))
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(v).sort())
      out[k] = normalize((v as Record<string, unknown>)[k], map)
    return out
  }
  return v
}

/** Compares every table; returns the number of rows compared. */
async function compareStores(label: string, p: Pair, carts: [string, string][]) {
  const m = await idMap(p, carts)
  const known = new Set(m.values())
  const mapA = (id: string) => (known.has(id) ? id : '<uuid>')
  const mapB = (id: string) => m.get(id) ?? '<uuid>'
  let compared = 0
  for (const t of TABLES) {
    const drop = (r: Record<string, unknown>) => {
      const c = { ...r }
      for (const k of ['id', 'store_id', 'created_at', 'updated_at', ...(IGNORED[t.name] ?? [])])
        delete c[k]
      return c
    }
    const a = (await rows(t.sql, p.a.storeId))
      .map((r) => JSON.stringify(normalize(drop(r), mapA)))
      .sort()
    const b = (await rows(t.sql, p.b.storeId))
      .map((r) => JSON.stringify(normalize(drop(r), mapB)))
      .sort()
    compared += a.length
    const onlyA = a.filter((x) => !b.includes(x))
    const onlyB = b.filter((x) => !a.includes(x))
    if (a.length !== b.length)
      problems.push(`${label}: ${t.name}: ts ${a.length} rows, rs ${b.length} rows`)
    for (let i = 0; i < Math.max(onlyA.length, onlyB.length); i++) {
      tally.mismatches++
      const ra = onlyA[i] ? (JSON.parse(onlyA[i] as string) as Record<string, unknown>) : null
      const rb = onlyB[i] ? (JSON.parse(onlyB[i] as string) as Record<string, unknown>) : null
      if (!ra || !rb) {
        problems.push(`${label}: ${t.name}: only in ${ra ? 'ts' : 'rs'}: ${onlyA[i] ?? onlyB[i]}`)
        continue
      }
      for (const k of new Set([...Object.keys(ra), ...Object.keys(rb)])) {
        const x = JSON.stringify(ra[k])
        const y = JSON.stringify(rb[k])
        if (x !== y) problems.push(`${label}: ${t.name}.${k}\n      ts=${x}\n      rs=${y}`)
      }
    }
  }
  return compared
}

/** One case on both stores: the same cart(s), TS on A, the rule on B, then every row compared. */
async function both(
  label: string,
  p: Pair,
  carts: [string, string][],
  make: (s: Seed) => Omit<PlaceOrderInput, 'cartId'>,
  fill: Fill,
  opts: { cart?: [string, string]; unknown?: boolean; expect?: string } = {},
) {
  tally.cases++
  const [ca, cb] = opts.cart ?? [await cartIn(p.a, fill), await cartIn(p.b, fill)]
  if (!opts.cart) carts.push([ca, cb])
  const note: string[] = []
  let tsErr: string | null = null
  let rsErr: string | null = null
  let tsOrder: string | null = null
  let rsOrder: string | null = null
  try {
    tsOrder = (
      await placeOrderAndPay(app, p.a.storeId, {
        ...make(p.a),
        cartId: ca,
        secret: SECRET,
      } as PlaceOrderInput)
    ).orderId
  } catch (err) {
    tsErr = errCode(err)
  }
  try {
    rsOrder = (
      await placeB(
        p.b.storeId,
        { ...make(p.b), cartId: cb, secret: SECRET } as PlaceOrderInput,
        note,
        opts.unknown,
      )
    ).orderId
  } catch (err) {
    rsErr = errCode(err)
  }
  if (tsErr) tally.tsRefused++
  if (tsErr !== rsErr) {
    tally.mismatches++
    problems.push(`${label}: ts ${tsErr ?? 'placed'}, rs ${rsErr ?? 'placed'} (${note.join(', ')})`)
  }
  if (opts.expect && !note.join(', ').startsWith(opts.expect)) {
    tally.mismatches++
    problems.push(`${label}: expected "${opts.expect}", got "${note.join(', ')}"`)
  }
  const n = await compareStores(label, p, carts)
  tally.rows += n
  outcomes.push(
    `  ${label}: ${tsErr ? `refused ${tsErr}` : 'placed'} | B: ${note.join(', ')} | ${n} rows compared`,
  )
  return { ca, cb, tsOrder, rsOrder }
}

describe('place write parity', () => {
  it('writes what TS writes', async () => {
    const p: Pair = { a: await seed('a'), b: await seed('b') }
    const carts: [string, string][] = []
    const mouse = (n: number) => (s: Seed) => [[s.mouse.variantId, n]] as [string, number][]

    // COD: an order at once, stock held in Mumbai, order.placed.
    const cod = await both(
      'cod',
      p,
      carts,
      () => ({ paymentProvider: COD, checkout: checkoutFor('a') }),
      linesFill(mouse(2)),
      {
        expect: 'rust placed',
      },
    )
    // Same cart again (a double tap): the same order, never a second one.
    await both(
      'resubmit',
      p,
      carts,
      () => ({ paymentProvider: COD, checkout: checkoutFor('a') }),
      linesFill(mouse(2)),
      {
        cart: [cod.ca, cod.cb],
        expect: 'rust handback replay or rewrite',
      },
    )
    // Prepaid online: a checkout draft (draft number, no parcels, the hold given back).
    await both(
      'prepaid draft',
      p,
      carts,
      () => ({ paymentProvider: ONLINE, checkout: checkoutFor('b') }),
      linesFill(mouse(1)),
      {
        expect: 'rust placed',
      },
    )
    // The same shopper and items again while the draft is open: TS refuses it as a duplicate
    // checkout, and so does Rust (a refusal still goes to TS on B, which refuses too).
    await both(
      'draft written again',
      p,
      carts,
      () => ({ paymentProvider: ONLINE, checkout: checkoutFor('b') }),
      linesFill(mouse(1)),
      {
        expect: 'rust refused',
      },
    )
    // The draft's items by COD while the draft is open: refused the same way.
    await both(
      'cod after own draft',
      p,
      carts,
      () => ({ paymentProvider: COD, checkout: checkoutFor('b') }),
      linesFill(mouse(1)),
      {
        expect: 'rust refused',
      },
    )
    // Bank transfer: a draft and the "how to pay" event.
    await both(
      'transfer draft',
      p,
      carts,
      () => ({ paymentProvider: MANUAL, checkout: checkoutFor('c') }),
      linesFill((s) => [[s.cable.variantId, 1]]),
      {
        expect: 'rust placed',
      },
    )
    // Split parcels: the pad only in Delhi, the mouse in Mumbai (two parcels, inter-state GST).
    await both(
      'split parcels',
      p,
      carts,
      () => ({
        paymentProvider: COD,
        checkout: checkoutFor('d', { courierRequest: ' DTDC please ', note: 'ring twice' }),
      }),
      linesFill((s) => [
        [s.mouse.variantId, 1],
        [s.pad.variantId, 2],
      ]),
      { expect: 'rust placed' },
    )
    // One line split across both locations' keyboards; stock reaches zero (inventory.out).
    await both(
      'split one line',
      p,
      carts,
      () => ({ paymentProvider: COD, checkout: checkoutFor('e') }),
      linesFill((s) => [[s.keyboard.variantId, 2]]),
      {
        expect: 'rust placed',
      },
    )
    // Out of stock: refused, nothing written by either.
    await both(
      'out of stock',
      p,
      carts,
      () => ({ paymentProvider: COD, checkout: checkoutFor('f') }),
      staleLineFill((s) => [s.keyboard.variantId, 1]),
      {
        expect: 'rust refused',
      },
    )
    // Low stock crossing (6 → 2 cables): inventory.low.
    await both(
      'low stock',
      p,
      carts,
      () => ({ paymentProvider: COD, checkout: checkoutFor('g') }),
      linesFill((s) => [[s.cable.variantId, 3]]),
      {
        expect: 'rust placed',
      },
    )
    // Gift card spent: handed back, TS places it.
    await both(
      'gift card',
      p,
      carts,
      () => ({
        paymentProvider: ONLINE,
        checkout: checkoutFor('h'),
        giftCardIds: ['0199a000-0000-7000-8000-000000000001'],
      }),
      linesFill(mouse(1)),
      { expect: 'rust handback' },
    )
    await both(
      'store credit',
      p,
      carts,
      () =>
        ({
          paymentProvider: ONLINE,
          checkout: checkoutFor('h2'),
          storeCredit: { amountPaise: 100 },
        }) as Omit<PlaceOrderInput, 'cartId'>,
      linesFill(mouse(1)),
      { expect: 'rust handback' },
    )
    // Pre-order (deposit) lines: handed back.
    await owner.update(product).set({ preorderEnabled: true }).where(eq(product.title, 'Cable'))
    await both(
      'pre-order',
      p,
      carts,
      () => ({ paymentProvider: COD, checkout: checkoutFor('i') }),
      linesFill((s) => [[s.cable.variantId, 1]]),
      {
        expect: 'rust handback',
      },
    )
    await owner.update(product).set({ preorderEnabled: false }).where(eq(product.title, 'Cable'))
    // Marketing consent ticked at checkout.
    await both(
      'consent',
      p,
      carts,
      () => ({
        paymentProvider: COD,
        checkout: {
          ...checkoutFor('j'),
          marketing: { email: true, whatsapp: true },
        } as NonNullable<PlaceOrderInput['checkout']>,
      }),
      linesFill(mouse(1)),
      { expect: 'rust placed' },
    )
    // Rust committed but its answer was lost: the order is found by the cart, never placed twice.
    await both(
      'answer lost after commit',
      p,
      carts,
      () => ({ paymentProvider: COD, checkout: checkoutFor('k') }),
      linesFill(mouse(1)),
      {
        unknown: true,
        expect: 'rust placed, found by cart',
      },
    )

    // Settings: zone rates, COD fee, prepaid discount, no drafts, codes, quantity breaks.
    await withSettings(p.a)
    await withSettings(p.b)
    await both(
      'cod fee + zone rate',
      p,
      carts,
      () => ({ paymentProvider: COD, checkout: checkoutFor('l') }),
      linesFill(mouse(1)),
      {
        expect: 'rust placed',
      },
    )
    await both(
      'prepaid order (no drafts)',
      p,
      carts,
      () => ({ paymentProvider: ONLINE, checkout: checkoutFor('m') }),
      linesFill(mouse(1)),
      {
        expect: 'rust placed',
      },
    )
    await both(
      'code 10% on the cart',
      p,
      carts,
      () => ({ paymentProvider: COD, checkout: checkoutFor('n') }),
      linesFill(
        (s) => [
          [s.mouse.variantId, 1],
          [s.cable.variantId, 1],
        ],
        'SAVE10',
      ),
      { expect: 'rust placed' },
    )
    await both(
      'code typed: free shipping',
      p,
      carts,
      () => ({ paymentProvider: ONLINE, checkout: checkoutFor('o'), discountCode: 'SHIPFREE' }),
      linesFill(mouse(1)),
      {
        expect: 'rust placed',
      },
    )
    await both(
      'code with one use',
      p,
      carts,
      () => ({ paymentProvider: COD, checkout: checkoutFor('q'), discountCode: 'ONEONLY' }),
      linesFill(mouse(1)),
      {
        expect: 'rust placed',
      },
    )
    await both(
      'code used up',
      p,
      carts,
      () => ({ paymentProvider: COD, checkout: checkoutFor('r'), discountCode: 'ONEONLY' }),
      linesFill(mouse(1)),
      {
        expect: 'rust refused',
      },
    )
    // Quantity breaks: 3 mice at the 15% tier.
    const deal = DealInputSchema.parse({
      name: 'QB',
      title: 'Bundle',
      appliesTo: 'products',
      appliesToIds: [p.a.mouse.productId],
      tiers: [
        { quantity: 1, method: 'percent', value: 0 },
        { quantity: 2, method: 'percent', value: 1_000 },
        { quantity: 3, method: 'percent', value: 1_500 },
      ],
      defaultQuantity: 2,
    })
    // The app must be installed for its tiers to sell (quantityBreaksState).
    for (const id of [p.a.storeId, p.b.storeId])
      await owner.$client.unsafe(
        `update store set apps = jsonb_set(coalesce(apps, '{}'::jsonb), '{installed}',
           coalesce(apps->'installed', '[]'::jsonb) || '["quantity-breaks"]'::jsonb) where id = $1`,
        [id],
      )
    const dealA = (await inStore(p.a.storeId, (ctx) => saveDeal(ctx, deal))).id
    const dealB = (
      await inStore(p.b.storeId, (ctx) =>
        saveDeal(ctx, { ...deal, appliesToIds: [p.b.mouse.productId] }),
      )
    ).id
    const tierFill: Fill = async (s, ctx, id) => {
      const dealId = s === p.a ? dealA : dealB
      const lines = await tierLines(ctx, {
        dealId,
        productId: s.mouse.productId,
        lines: [{ variantId: s.mouse.variantId, quantity: 3 }],
      })
      await addTierToCart(ctx, id, lines)
    }
    await both(
      'quantity breaks',
      p,
      carts,
      () => ({ paymentProvider: COD, checkout: checkoutFor('s') }),
      tierFill,
      { expect: 'rust placed' },
    )

    // Two taps at once on one cart: one order (the second waits for the cart, then replays).
    const ca = await cartIn(p.a, linesFill(mouse(1)))
    const cb = await cartIn(p.b, linesFill(mouse(1)))
    carts.push([ca, cb])
    const input = (_s: Seed, cartId: string) =>
      ({
        paymentProvider: COD,
        checkout: checkoutFor('t'),
        cartId,
        secret: SECRET,
      }) as PlaceOrderInput
    const ta = await Promise.allSettled([
      placeOrderAndPay(app, p.a.storeId, input(p.a, ca)),
      placeOrderAndPay(app, p.a.storeId, input(p.a, ca)),
    ])
    const noteB: string[] = []
    const tb = await Promise.allSettled([
      placeB(p.b.storeId, input(p.b, cb), noteB),
      placeB(p.b.storeId, input(p.b, cb), noteB),
    ])
    const ids = (r: PromiseSettledResult<{ orderId: string }>[]) =>
      new Set(r.flatMap((x) => (x.status === 'fulfilled' ? [x.value.orderId] : [])))
    tally.cases++
    if (ids(ta).size !== 1 || ids(tb).size !== 1) {
      tally.mismatches++
      problems.push(
        `double tap: ts orders ${ids(ta).size}, rs orders ${ids(tb).size} (${noteB.join(', ')})`,
      )
    }
    tally.rows += await compareStores('double tap', p, carts)
    outcomes.push(`  double tap: B: ${noteB.join(', ')}`)

    expect(contacted).toEqual([])
    expect(problems).toEqual([])
  })
})
