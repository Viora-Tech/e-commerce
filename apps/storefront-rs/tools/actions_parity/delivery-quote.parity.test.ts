/**
 * The whole delivery quote at checkout, the storefront's own `checkoutDelivery` vs Rust
 * (`POST /rs/actions/checkout/delivery-quote`), on fresh fixtures in the TEST database and the
 * local Dragonfly. Courier answers are faked by writing the same cache entries both sides read
 * (`deliveryQuoteKey`, `{at, answer}`). Since 29 Dec Rust asks couriers live too: those
 * scenarios are in delivery-live.parity.test.ts. Here every courier request (none is expected)
 * goes to the local courier fakes on both sides, never to a real courier.
 *
 * Per step: the answer (quote id aside), the snapshot each side wrote (`quoteId` and
 * `createdAt` aside) and the hourly counters. Keys are under the test stores' ids and are
 * deleted afterwards. Run like cart.parity.test.ts.
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { createDb, deliveryOption, deliveryRouteRule, deliveryRouteSetting, inventoryLevel, location, product, store, variant, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { sharedRedis } from '../../../../packages/queue/src/index'
import { asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkoutDelivery } from '../../../storefront/src/lib/delivery-options'
import { installCourierFetchShim } from '../../../api-rs/tools/courier_fetch_shim'
import { startNodeCourierFake } from './courier-fake-node'
import { addToCart, createCart } from '../../../../packages/core/src/cart/cart'
import { createProduct } from '../../../../packages/core/src/catalog/products'
import type { StoreContext } from '../../../../packages/core/src/context'
import { deliverySnapshotKey } from '../../../../packages/core/src/shipping/delivery-options/checkout'
import { deliveryQuoteKey } from '../../../../packages/core/src/shipping/delivery-options/quotes'
import { cartParcelFor, cartLineKeys } from '../../../../packages/core/src/shipping/delivery-options/service'
import { quoteCartShipping } from '../../../../packages/core/src/shipping/profiles-service'
import { parseShippingSettings } from '../../../../packages/core/src/shipping/settings'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const PORT = Number(process.env.RS_PORT ?? 4630)
const BASE = `http://127.0.0.1:${PORT}/rs/actions`
const SECRET = process.env.SETTINGS_SECRET ?? 'rs-parity-secret-not-real'
const redis = sharedRedis(process.env.REDIS_URL as string)

let rust: ChildProcess | null = null
let fake: Awaited<ReturnType<typeof startNodeCourierFake>> | null = null
let unshim: (() => void) | null = null
const tally = { steps: 0, answers: 0, snapshots: 0, counters: 0, fallbacks: 0, mismatches: 0 }
const stores: string[] = []

beforeAll(async () => {
  const bin = process.env.RS_BIN
  if (!bin) throw new Error('RS_BIN: path to the built storefront-rs binary')
  fake = await startNodeCourierFake()
  unshim = installCourierFetchShim(fake.url, fake.hosts)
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
      STOREFRONT_RS_COURIER_FAKE: fake.url,
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  rust.on('exit', (code) => console.error(`storefront-rs exited: ${code}`))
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
  unshim?.()
  await fake?.stop()
  let deleted = 0
  for (const id of stores) {
    const keys = await redis.keys(`*${id}*`)
    if (keys.length) deleted += await redis.del(...keys)
  }
  console.log(`DELIVERY QUOTE PARITY ${JSON.stringify(tally)} (test keys deleted: ${deleted})`)
  if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `TALLY delivery-quote ${JSON.stringify(tally)}\n`)
  await owner.$client.end()
  await app.$client.end()
  redis.disconnect()
})

const inStore = <T>(storeId: string, fn: (ctx: StoreContext) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx }))

type To = { pincode: string; stateCode: string }
type Answer = { serviceable: boolean | null; notServed?: string; services: Record<string, unknown>[] }

const svc = (serviceId: string, serviceLabel: string, carrier: string | null, price: number | null, cod: number | null, min: number | null, max: number | null, extra: Record<string, unknown> = {}) => ({
  serviceId,
  serviceLabel,
  carrier,
  pricePaise: price,
  codPricePaise: cod,
  insurancePaise: null,
  minTransitDays: min,
  maxTransitDays: max,
  codAvailable: cod !== null,
  ...extra,
})

/** The same fake courier answers, written where both sides look (the parcel the cart becomes). */
async function seedAnswers(storeId: string, cartId: string, to: To, answers: Record<string, Answer | null>, ageMs = 60_000) {
  const { settings, parcel, value } = await inStore(storeId, async (ctx) => {
    const [s] = await owner.select({ shipping: store.shipping }).from(store).where(eq(store.id, storeId))
    const settings = parseShippingSettings(s?.shipping)
    const zone = await quoteCartShipping(ctx, cartId, to)
    const parcel = await cartParcelFor(ctx.tx, await cartLineKeys(ctx.tx, cartId), settings.boxPresets)
    return { settings, parcel, value: zone.measure?.valuePaise ?? 0 }
  })
  for (const [id, answer] of Object.entries(answers)) {
    const key = deliveryQuoteKey(
      storeId,
      id,
      { originPincode: settings.policy.originPincode, destinationPincode: to.pincode, weightGrams: parcel.billedGrams, valuePaise: value, dimensionsCm: parcel.dimensionsCm },
      settings.providers[id],
    )
    if (answer === null) await redis.del(key)
    else await redis.set(key, JSON.stringify({ at: Date.now() - ageMs, answer }), 'EX', 3600)
  }
}

async function tsQuote(storeId: string, cartId: string, to: To, opts: { insure?: boolean; quoteId?: string | null }) {
  const r = await inStore(storeId, (ctx) => checkoutDelivery(ctx.tx, storeId, cartId, to, opts))
  if (!r) return null
  const { afterDiscount: _, ...zone } = r.zone
  return JSON.parse(JSON.stringify({ zone, delivery: r.delivery }))
}

async function rsQuote(storeId: string, cartId: string, body: Record<string, unknown>) {
  const res = await fetch(`${BASE}/checkout/delivery-quote`, {
    method: 'POST',
    headers: { 'x-store-id': storeId, 'content-type': 'application/json', cookie: `wc_cart=${cartId}` },
    body: JSON.stringify(body),
  })
  const text = await res.text()
  return { status: res.status, why: res.headers.get('x-rs-fallback'), body: res.status === 200 ? JSON.parse(text) : text }
}

const snapshotOf = async (storeId: string, quoteId: string | undefined) => {
  if (!quoteId) return null
  const raw = await redis.get(deliverySnapshotKey(storeId, quoteId))
  if (!raw) return null
  const { quoteId: _q, createdAt: _c, ...rest } = JSON.parse(raw)
  return rest
}

const counters = async (storeId: string) => {
  const keys = (await redis.keys(`{shipping}:delivery-*:${storeId}:*`)).filter((k) => /delivery-(quotes|backup):/.test(k)).sort()
  const out: Record<string, string | null> = {}
  for (const k of keys) out[k.replace(storeId, 'S').replace(/:\d+$/, ':H')] = await redis.get(k)
  return out
}

const withoutId = (q: { delivery?: { quoteId?: string } } | null) => (q?.delivery ? { ...q, delivery: { ...q.delivery, quoteId: '<id>' } } : q)

/**
 * One quote both sides, on twin carts (each keeps its own snapshot). `again`: the previous
 * quote ids to repeat with (the insurance tick).
 */
async function compare(label: string, storeId: string, carts: { ts: string; rs: string }, to: To, opts: { insure?: boolean; again?: { ts: string; rs: string } } = {}) {
  const before = await counters(storeId)
  const ts = await tsQuote(storeId, carts.ts, to, { insure: opts.insure, quoteId: opts.again?.ts ?? null })
  // TS counts the quote without waiting (`void recordCheckoutQuote`).
  await new Promise((r) => setTimeout(r, 100))
  const tsCounters = await counters(storeId)
  const rs = await rsQuote(storeId, carts.rs, { ...to, ...(opts.insure !== undefined ? { insure: opts.insure } : {}), ...(opts.again ? { quoteId: opts.again.rs } : {}) })
  const rsCounters = await counters(storeId)
  tally.steps++
  if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `${JSON.stringify({ label, ts, rs })}\n`)
  try {
    expect(rs.status, `${label}: ${rs.why ?? ''} ${typeof rs.body === 'string' ? rs.body : ''}`).toBe(200)
    expect(withoutId(rs.body), label).toEqual(withoutId(ts))
    tally.answers++
    if (opts.again && ts) {
      expect(ts.delivery.quoteId, `${label} TS reused`).toBe(opts.again.ts)
      expect(rs.body.delivery.quoteId, `${label} Rust reused`).toBe(opts.again.rs)
    }
    expect(await snapshotOf(storeId, rs.body?.delivery?.quoteId), `${label} snapshot`).toEqual(await snapshotOf(storeId, ts?.delivery?.quoteId))
    tally.snapshots++
    // The quote counter moves by the same amount for each side.
    const step = (a: Record<string, string | null>, b: Record<string, string | null>) =>
      Object.fromEntries(Object.keys({ ...a, ...b }).map((k) => [k, Number(b[k] ?? 0) - Number(a[k] ?? 0)]))
    expect(step(tsCounters, rsCounters), `${label} counters`).toEqual(step(before, tsCounters))
    tally.counters++
  } catch (e) {
    tally.mismatches++
    throw e
  }
  return { ts: ts?.delivery?.quoteId as string, rs: rs.body?.delivery?.quoteId as string }
}

/** Rust only: a case where TS would call a courier live; Rust must hand it back. */
async function handsBack(label: string, storeId: string, cartId: string, to: To, why: string) {
  const rs = await rsQuote(storeId, cartId, to)
  tally.steps++
  tally.fallbacks++
  try {
    expect({ status: rs.status, why: rs.why }, label).toEqual({ status: 501, why })
  } catch (e) {
    tally.mismatches++
    throw e
  }
}

const SHIPPING = {
  enabled: ['delhivery', 'shipway', 'rapidshyp', 'shiprocket'],
  inactive: ['shiprocket'],
  providers: {
    delhivery: { apiToken: 'fake-token', clientName: 'RS', pickupLocationName: 'Home', originPincode: '400070' },
    shipway: { email: 'ops@example.com', licenseKey: 'fake', warehouseId: '12', originPincode: '400070' },
    rapidshyp: { apiKey: 'fake', storeName: 'RS', pickupAddressName: 'Home', originPincode: '400070' },
    shiprocket: { email: 'ops@example.com', password: 'x', pickupLocationName: 'Home', originPincode: '400070' },
  },
  policy: { originPincode: '400070', cutoff: '23:59' },
  boxPresets: [{ id: 'small', name: 'Small', lengthCm: 25, widthCm: 20, heightCm: 6, weightGrams: 150, isDefault: true }],
}

const DELHIVERY: Answer = {
  serviceable: true,
  services: [svc('S', 'Surface', null, 6500, 9500, 3, 5), svc('E', 'Express', null, 11_800, 14_800, 1, 2)],
}
const SHIPWAY: Answer = {
  serviceable: true,
  services: [svc('11', 'Bluedart Air', 'Blue Dart', 9800, 12_800, 1, 3), svc('7', 'Delhivery Surface', 'Delhivery', 6100, null, 4, 6), svc('19', 'Xpressbees Surface', 'Xpressbees', 5400, 8400, 4, 7)],
}
const RAPIDSHYP: Answer = { serviceable: true, services: [svc('ekart_s', 'Ekart Surface', 'Ekart', 5900, 8900, 3, 6, { insurancePaise: 1200 })] }

describe('checkout delivery quote', () => {
  it('cached courier answers, options, rules, insurance tick, snapshots', async () => {
    await resetDb(owner)
    const [s] = await owner
      .insert(store)
      .values({ slug: 'rsq', name: 'RSQ', address: { state: 'Maharashtra', pincode: '400070' }, shipping: SHIPPING, apps: { installed: ['delhivery', 'shipway', 'rapidshyp', 'shiprocket'] } })
      .returning()
    const storeId = s?.id as string
    stores.push(storeId)
    const make = async (title: string, price: number, grams: number) => {
      const id = await inStore(storeId, ({ tx }) => createProduct(tx, storeId, { title, status: 'active', options: [], variants: [{ optionValues: [], pricePaise: price }] }))
      const [v] = await owner.select().from(variant).where(eq(variant.productId, id)).orderBy(asc(variant.position))
      await owner.insert(inventoryLevel).values({ storeId, variantId: v?.id as string, onHand: 100 }).onConflictDoNothing()
      await owner.update(inventoryLevel).set({ onHand: 100 }).where(eq(inventoryLevel.variantId, v?.id as string))
      await owner.update(variant).set({ weightGrams: grams }).where(eq(variant.id, v?.id as string))
      return { productId: id, variantId: v?.id as string }
    }
    const mouse = await make('Mouse', 549_900, 90)
    const pad = await make('Pad', 249_900, 400)
    const keyboard = await make('Keyboard', 1_299_900, 1500)
    await owner.update(product).set({ productType: 'Mouse', tags: ['mice'] }).where(eq(product.id, mouse.productId))
    const twins = async (lines: [string, number][]) => {
      const one = () =>
        inStore(storeId, async (ctx) => {
          const id = await createCart(ctx)
          for (const [v, q] of lines) await addToCart(ctx, id, v, q, { marketId: null })
          return id
        })
      return { ts: await one(), rs: await one() }
    }
    const MH = { pincode: '400053', stateCode: 'MH' }
    const KA = { pincode: '560001', stateCode: 'KA' }
    const seedBoth = async (c: { ts: string; rs: string }, to: To, a: Record<string, Answer | null>, age?: number) => {
      await seedAnswers(storeId, c.ts, to, a, age)
      await seedAnswers(storeId, c.rs, to, a, age)
    }
    const all = { delhivery: DELHIVERY, shipway: SHIPWAY, rapidshyp: RAPIDSHYP }

    // Off: no app installed for Delivery options.
    let c = await twins([[mouse.variantId, 1]])
    await compare('app off', storeId, c, MH)

    await owner.update(store).set({ apps: { installed: ['delhivery', 'shipway', 'rapidshyp', 'shiprocket', 'delivery-options'] } }).where(eq(store.id, storeId))
    await owner.insert(deliveryOption).values([
      { storeId, name: 'Standard', position: 0, config: { speed: 'standard', strategy: 'cheapest' } },
      { storeId, name: 'Express', position: 1, config: { speed: 'express', strategy: 'fastest', cod: { mode: 'prepaid_only' } } },
    ])
    await owner.insert(deliveryRouteSetting).values([
      { storeId, key: 'carrier:delhivery|channel:direct', insures: true, insuranceBps: 50, insuranceMinPaise: 2500 },
      { storeId, key: 'carrier:ekart|channel:aggregator', insures: true },
    ])
    for (const [label, lines] of [
      ['one mouse', [[mouse.variantId, 1]]],
      ['pad + keyboard', [[pad.variantId, 2], [keyboard.variantId, 1]]],
      ['three keyboards', [[keyboard.variantId, 3]]],
    ] as [string, [string, number][]][]) {
      for (const to of [MH, KA]) {
        c = await twins(lines)
        await seedBoth(c, to, all)
        const first = await compare(`${label} ${to.stateCode}`, storeId, c, to)
        await compare(`${label} ${to.stateCode} tick insurance`, storeId, c, to, { insure: true, again: first })
        await compare(`${label} ${to.stateCode} untick`, storeId, c, to, { insure: false, again: first })
      }
    }

    // One courier says it does not serve the PIN; another has nothing cached at all.
    c = await twins([[pad.variantId, 1]])
    await seedBoth(c, MH, { delhivery: { serviceable: false, notServed: 'embargo', services: [] }, shipway: SHIPWAY, rapidshyp: RAPIDSHYP })
    await compare('delhivery not serving', storeId, c, MH)
    // A courier with nothing cached, or a stale answer, is asked live: delivery-live.parity.test.ts.

    // Courier list layout, a Fixed-price rule for mice, a rule pinning Delhivery Express.
    await owner
      .update(store)
      .set({ apps: { installed: ['delhivery', 'shipway', 'rapidshyp', 'shiprocket', 'delivery-options'], settings: { 'delivery-options': { layout: 'list' } } } })
      .where(eq(store.id, storeId))
    await owner.insert(deliveryRouteRule).values({
      storeId,
      name: 'Mice',
      position: 0,
      config: { target: { kind: 'tags', values: ['mice'] }, routes: [{ carrier: 'delhivery' }, { carrier: 'bluedart' }], defaultRoute: { carrier: 'delhivery', speed: 'express' }, price: { mode: 'fixed', fixedPaise: 4900, packingPaise: 1000 } },
    })
    for (const [label, lines] of [
      ['list: mouse', [[mouse.variantId, 1]]],
      ['list: mouse + pad', [[mouse.variantId, 1], [pad.variantId, 1]]],
    ] as [string, [string, number][]][]) {
      c = await twins(lines)
      await seedBoth(c, MH, all)
      const first = await compare(label, storeId, c, MH)
      await compare(`${label} tick`, storeId, c, MH, { insure: true, again: first })
    }

    // Products whose rules share no courier (a split by rule asks the new parcels live):
    // delivery-live.parity.test.ts.
    await owner.delete(deliveryRouteRule).where(eq(deliveryRouteRule.storeId, storeId))

    // Two more active locations without stock: the default one still sends it all, one parcel.
    await owner.insert(location).values([
      { storeId, name: 'A' },
      { storeId, name: 'B' },
    ])
    c = await twins([[mouse.variantId, 1], [pad.variantId, 1]])
    await seedBoth(c, MH, all)
    await compare('two locations, stock at one', storeId, c, MH)
  })
})
