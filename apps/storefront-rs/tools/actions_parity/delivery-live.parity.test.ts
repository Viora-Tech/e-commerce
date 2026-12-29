/**
 * The delivery quote with LIVE courier calls and split carts: the storefront's own
 * `checkoutDelivery` vs Rust (`POST /rs/actions/checkout/delivery-quote`), on fresh fixtures in
 * the TEST database and the local Dragonfly. Every courier request goes to the api-rs courier
 * fakes on a local node server (courier-fake-node.ts): Rust through
 * `STOREFRONT_RS_COURIER_FAKE`, TS through api-rs's fetch shim, which refuses any real courier
 * host. No real courier is ever called.
 *
 * Each step runs on one side, then the other, with the courier keys of the store cleared before
 * each side (a side's own live calls write the quote cache, the health list and the breaker).
 * Compared per step: the answer (quote id aside), the snapshot (answers' `ms` and the breaker's
 * `since` aside), the courier cache entries and health records each side left (times aside),
 * and what each side asked the fake couriers (method, host, path, query and body).
 *
 * Run like cart.parity.test.ts (RS_BIN=..., bunx vitest ... delivery-live.parity).
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { createDb, deliveryOption, deliveryRouteRule, deliveryRouteSetting, inventoryLevel, location, product, store, variant, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sharedRedis } from '../../../../packages/queue/src/index'
import { addToCart, createCart } from '../../../../packages/core/src/cart/cart'
import { createProduct } from '../../../../packages/core/src/catalog/products'
import type { StoreContext } from '../../../../packages/core/src/context'
import { deliverySnapshotKey } from '../../../../packages/core/src/shipping/delivery-options/checkout'
import { deliveryQuoteKey } from '../../../../packages/core/src/shipping/delivery-options/quotes'
import { cartLineKeys, cartParcelFor } from '../../../../packages/core/src/shipping/delivery-options/service'
import { quoteCartShipping } from '../../../../packages/core/src/shipping/profiles-service'
import { parseShippingSettings } from '../../../../packages/core/src/shipping/settings'
import { installCourierFetchShim } from '../../../api-rs/tools/courier_fetch_shim'
import { checkoutDelivery } from '../../../storefront/src/lib/delivery-options'
import { askedBy, startNodeCourierFake } from './courier-fake-node'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const PORT = Number(process.env.RS_LIVE_PORT ?? 4637)
const BASE = `http://127.0.0.1:${PORT}/rs/actions`
const SECRET = process.env.SETTINGS_SECRET ?? 'rs-parity-secret-not-real'
const redis = sharedRedis(process.env.REDIS_URL as string)

let rust: ChildProcess | null = null
let fake: Awaited<ReturnType<typeof startNodeCourierFake>> | null = null
let unshim: (() => void) | null = null
const tally = { steps: 0, answers: 0, snapshots: 0, courierState: 0, requests: 0, parcels: 0, liveAnswers: 0, fallbacks: 0, mismatches: 0 }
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
  console.log(`DELIVERY LIVE PARITY ${JSON.stringify(tally)} (test keys deleted: ${deleted})`)
  if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `TALLY delivery-live ${JSON.stringify(tally)}\n`)
  await owner.$client.end()
  await app.$client.end()
  redis.disconnect()
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const inStore = <T>(storeId: string, fn: (ctx: StoreContext) => Promise<T>) => withStore(app, storeId, (tx) => fn({ storeId, tx }))
type To = { pincode: string; stateCode: string }

async function tsQuote(storeId: string, cartId: string, to: To, opts: { insure?: boolean; quoteId?: string | null }) {
  const r = await inStore(storeId, (ctx) => checkoutDelivery(ctx.tx, storeId, cartId, to, opts))
  if (!r) return { status: 200, body: null as unknown }
  const { afterDiscount: _, ...zone } = r.zone
  return { status: 200, body: JSON.parse(JSON.stringify({ zone, delivery: r.delivery })) }
}

async function rsQuote(storeId: string, cartId: string, to: To, opts: { insure?: boolean; quoteId?: string | null }) {
  const res = await fetch(`${BASE}/checkout/delivery-quote`, {
    method: 'POST',
    headers: { 'x-store-id': storeId, 'content-type': 'application/json', cookie: `wc_cart=${cartId}` },
    body: JSON.stringify({ ...to, ...(opts.insure !== undefined ? { insure: opts.insure } : {}), ...(opts.quoteId ? { quoteId: opts.quoteId } : {}) }),
  })
  const text = await res.text()
  return { status: res.status, why: res.headers.get('x-rs-fallback'), body: res.status === 200 ? JSON.parse(text) : text }
}

const COURIER_KEYS = /delivery-(quote|health|breaker|breaker-fails):/

async function clearCourierKeys(storeId: string) {
  const keys = (await redis.keys(`{shipping}:delivery-*${storeId}*`)).filter((k) => COURIER_KEYS.test(k))
  if (keys.length) await redis.del(...keys)
}

/** What a side's courier calls left in Dragonfly, times aside. */
async function courierState(storeId: string) {
  const keys = (await redis.keys(`{shipping}:delivery-*${storeId}*`)).filter((k) => COURIER_KEYS.test(k)).sort()
  const out: Record<string, unknown> = {}
  for (const k of keys) {
    const name = k.replace(storeId, 'S')
    if (k.includes('delivery-health:')) {
      const list = (await redis.lrange(k, 0, -1)).map((x) => JSON.parse(x) as { ok: boolean; error: string | null })
      out[name] = list.map((c) => ({ ok: c.ok, error: c.error }))
    } else if (k.includes('delivery-breaker-fails:')) {
      out[name] = await redis.get(k)
    } else {
      const v = JSON.parse((await redis.get(k)) ?? 'null')
      if (k.includes('delivery-breaker:')) out[name] = { error: v?.error, since: typeof v?.since }
      else out[name] = { answer: v?.answer, at: typeof v?.at }
    }
  }
  return out
}

const normAnswer = (a: Record<string, unknown>) => ({
  ...a,
  ...('ms' in a ? { ms: typeof a.ms === 'number' ? '<ms>' : a.ms } : {}),
  ...(typeof a.error === 'string' ? { error: a.error.replace(/^Skipped since \S+: failing$/, 'Skipped since <at>: failing') } : {}),
})

async function snapshotOf(storeId: string, quoteId: string | undefined) {
  if (!quoteId) return null
  const raw = await redis.get(deliverySnapshotKey(storeId, quoteId))
  if (!raw) return null
  const { quoteId: _q, createdAt: _c, ...rest } = JSON.parse(raw)
  rest.answers = (rest.answers ?? []).map(normAnswer)
  if (rest.parcels) rest.parcels = rest.parcels.map((p: { answers: Record<string, unknown>[] }) => ({ ...p, answers: p.answers.map(normAnswer) }))
  return rest
}

const withoutId = (q: unknown) => {
  const v = q as { delivery?: { quoteId?: string } } | null
  return v?.delivery ? { ...v, delivery: { ...v.delivery, quoteId: '<id>' } } : v
}

type Ask = { label: string; cart: { ts: string; rs: string }; to: To; insure?: boolean; again?: number; keep?: boolean }
type Seen = { status: number; why?: string | null; body: unknown; snapshot: unknown; state: Record<string, unknown>; asked: unknown[] }

/**
 * Run `asks` on TS, then on Rust (courier keys cleared before each side, and before each ask
 * unless `keep`), and compare ask by ask. `again`: repeat with the quote id of ask number `again`.
 */
async function both(storeId: string, asks: Ask[], prime?: (side: 'ts' | 'rs', cart: string) => Promise<void>) {
  const run = async (side: 'ts' | 'rs') => {
    await clearCourierKeys(storeId)
    const seen: Seen[] = []
    for (const a of asks) {
      if (!a.keep && a.again === undefined) await clearCourierKeys(storeId)
      if (prime) await prime(side, a.cart[side])
      fake?.clear()
      const quoteId = a.again !== undefined ? ((seen[a.again]?.body as { delivery?: { quoteId?: string } })?.delivery?.quoteId ?? null) : null
      const opts = { insure: a.insure, quoteId }
      const r = side === 'ts' ? await tsQuote(storeId, a.cart.ts, a.to, opts) : await rsQuote(storeId, a.cart.rs, a.to, opts)
      // Live calls write the cache and the health list after the answer (TS without waiting).
      await sleep(500)
      const body = r.body as { delivery?: { quoteId?: string } } | null
      seen.push({ ...r, snapshot: await snapshotOf(storeId, body?.delivery?.quoteId), state: await courierState(storeId), asked: askedBy(fake?.requests() ?? [], side) })
    }
    return seen
  }
  const ts = await run('ts')
  const rs = await run('rs')
  asks.forEach((a, i) => {
    const t = ts[i] as Seen
    const r = rs[i] as Seen
    tally.steps++
    if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `${JSON.stringify({ label: a.label, ts: t, rs: r })}\n`)
    try {
      expect(r.status, `${a.label}: ${r.why ?? ''} ${typeof r.body === 'string' ? r.body : ''}`).toBe(200)
      expect(withoutId(r.body), a.label).toEqual(withoutId(t.body))
      tally.answers++
      expect(r.snapshot, `${a.label} snapshot`).toEqual(t.snapshot)
      tally.snapshots++
      const snap = t.snapshot as { answers?: { source?: string }[]; parcels?: unknown[] } | null
      tally.liveAnswers += (snap?.answers ?? []).filter((x) => x.source === 'live').length
      if (snap?.parcels) tally.parcels += snap.parcels.length
      expect(r.state, `${a.label} courier cache / health`).toEqual(t.state)
      tally.courierState++
      expect(r.asked, `${a.label} courier requests`).toEqual(t.asked)
      tally.requests++
    } catch (e) {
      tally.mismatches++
      failed.push(`${a.label}: ${(e as Error).message.split('\n')[0]}`)
    }
  })
}

/** Steps that differed; every step runs, the test fails at the end when any did. */
const failed: string[] = []

const ORIGIN = '131028'
const SHIPPING = {
  enabled: ['delhivery', 'shiprocket', 'rapidshyp', 'shipway', 'xpressbees', 'ekart', 'shadowfax', 'bluedart', 'dtdc', 'fake'],
  providers: {
    delhivery: { apiToken: 'test-token-not-real', clientName: 'PARITY', pickupLocationName: 'Parity WH', originPincode: ORIGIN },
    shiprocket: { email: 'parity@example.test', password: 'not-a-real-password', pickupLocationName: 'Parity WH', originPincode: ORIGIN },
    rapidshyp: { apiKey: 'rs-fake-key', storeName: 'DEFAULT', pickupAddressName: 'Fake Warehouse', originPincode: ORIGIN },
    shipway: { email: 'parity@example.test', licenseKey: 'sw-fake-licence', warehouseId: '1234', originPincode: ORIGIN },
    xpressbees: { email: 'ops@example.test', password: 'p', warehouseName: 'W', originPincode: ORIGIN },
    ekart: { clientId: 'c1', username: 'u', password: 'p', originPincode: ORIGIN, sellerName: 'S', sellerAddress: 'A' },
    shadowfax: { apiToken: 't1', originPincode: ORIGIN },
    bluedart: { clientId: 'bd', clientSecret: 's', loginId: 'L', licenceKey: 'K', customerCode: 'C', originArea: 'DEL', originPincode: ORIGIN },
    dtdc: { apiKey: 'k', customerCode: 'C', originPincode: ORIGIN },
  },
  policy: { originPincode: ORIGIN, cutoff: '23:59', codAllowed: true },
  boxPresets: [{ id: 'small', name: 'Small', lengthCm: 25, widthCm: 20, heightCm: 6, weightGrams: 150, isDefault: true }],
}
const INSTALLED = ['delhivery', 'shiprocket', 'rapidshyp', 'shipway', 'xpressbees', 'ekart', 'shadowfax', 'bluedart', 'dtdc', 'delivery-options']

describe('checkout delivery quote, live couriers and split carts', () => {
  it('live answers, failures, breaker, stale stand-ins, split by location and by rule', async () => {
    await resetDb(owner)
    const [s] = await owner.insert(store).values({ slug: 'rsl', name: 'RSL', address: { state: 'Haryana', pincode: ORIGIN }, shipping: SHIPPING, apps: { installed: INSTALLED } }).returning()
    const storeId = s?.id as string
    stores.push(storeId)
    // Locations first (stock lands on the default one).
    const [home] = await owner.insert(location).values({ storeId, name: 'Kundli', isDefault: true, stateCode: 'HR', pincode: ORIGIN, fulfilsOnlineOrders: true }).returning()
    const make = async (title: string, price: number, grams: number, stock: number) => {
      const id = await inStore(storeId, ({ tx }) => createProduct(tx, storeId, { title, status: 'active', options: [], variants: [{ optionValues: [], pricePaise: price }] }))
      const [v] = await owner.select().from(variant).where(eq(variant.productId, id)).orderBy(asc(variant.position))
      await owner.insert(inventoryLevel).values({ storeId, variantId: v?.id as string, locationId: home?.id as string, onHand: stock }).onConflictDoNothing()
      await owner.update(inventoryLevel).set({ onHand: stock }).where(eq(inventoryLevel.variantId, v?.id as string))
      await owner.update(variant).set({ weightGrams: grams }).where(eq(variant.id, v?.id as string))
      return { productId: id, variantId: v?.id as string }
    }
    const mouse = await make('Mouse', 549_900, 90, 50)
    const pad = await make('Pad', 249_900, 400, 50)
    const keyboard = await make('Keyboard', 1_299_900, 1500, 50)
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
    await owner.insert(deliveryOption).values([
      { storeId, name: 'Standard', position: 0, config: { speed: 'standard', strategy: 'cheapest', cod: { mode: 'allowed' } } },
      { storeId, name: 'Express', position: 1, config: { speed: 'express', strategy: 'fastest', cod: { mode: 'prepaid_only' } } },
    ])
    await owner.insert(deliveryRouteSetting).values([{ storeId, key: 'carrier:delhivery|channel:direct', insures: true, insuranceBps: 50, insuranceMinPaise: 2500 }])
    const MH = { pincode: '400053', stateCode: 'MH' }
    const KA = { pincode: '560001', stateCode: 'KA' }

    // Every courier asked live; then the same cart again (fresh cache), the insurance tick.
    const mouseCart = await twins([[mouse.variantId, 1]])
    const bigCart = await twins([[pad.variantId, 2], [keyboard.variantId, 1]])
    await both(storeId, [
      { label: 'live: mouse MH', cart: mouseCart, to: MH },
      { label: 'cached: mouse MH again', cart: mouseCart, to: MH, keep: true },
      { label: 'snapshot: mouse MH tick', cart: mouseCart, to: MH, insure: true, again: 0 },
      { label: 'live: pad + keyboard KA', cart: bigCart, to: KA },
    ])

    // Couriers that fail or do not serve: Shipway HTTP 500 (400004), several "not serviceable"
    // (400003), Delhivery's PIN lookup HTTP 500 (500500), no couriers at all (999999).
    for (const pin of ['400004', '400003', '500500', '999999']) {
      const c = await twins([[pad.variantId, 1]])
      await both(storeId, [{ label: `failures: PIN ${pin}`, cart: c, to: { pincode: pin, stateCode: 'MH' } }])
    }

    // The breaker: Shipway fails three times in a row, then is skipped (failing).
    const failing = await twins([[mouse.variantId, 1]])
    const F = { pincode: '400004', stateCode: 'MH' }
    await both(storeId, [
      { label: 'breaker 1', cart: failing, to: F },
      { label: 'breaker 2', cart: failing, to: F, keep: true },
      { label: 'breaker 3', cart: failing, to: F, keep: true },
      { label: 'breaker open', cart: failing, to: F, keep: true },
    ])

    // A stale answer (7 h old) for every courier: asked live again within the short deadline.
    const staleCart = await twins([[keyboard.variantId, 1]])
    const settings = parseShippingSettings(SHIPPING)
    const seedStale = async (_side: 'ts' | 'rs', cartId: string) => {
      const { parcel, value } = await inStore(storeId, async (ctx) => {
        const zone = await quoteCartShipping(ctx, cartId, KA)
        return { parcel: await cartParcelFor(ctx.tx, await cartLineKeys(ctx.tx, cartId), settings.boxPresets), value: zone.measure?.valuePaise ?? 0 }
      })
      for (const id of SHIPPING.enabled) {
        const key = deliveryQuoteKey(storeId, id, { originPincode: ORIGIN, destinationPincode: KA.pincode, weightGrams: parcel.billedGrams, valuePaise: value, dimensionsCm: parcel.dimensionsCm }, settings.providers[id])
        await redis.set(key, JSON.stringify({ at: Date.now() - 7 * 3600 * 1000, answer: { serviceable: true, services: [{ serviceId: 'old', serviceLabel: 'Old', carrier: null, pricePaise: 100, codPricePaise: null, insurancePaise: null, minTransitDays: 9, maxTransitDays: 9, codAvailable: null }] } }), 'EX', 3600)
      }
    }
    await both(storeId, [{ label: 'stale answers asked again', cart: staleCart, to: KA }], seedStale)

    // Two warehouses: pads only in Mumbai (courier pickup there), mice only at home.
    const [mumbai] = await owner
      .insert(location)
      .values({ storeId, name: 'Mumbai', stateCode: 'MH', pincode: '400070', line1: 'Unit 4', city: 'Mumbai', fulfilsOnlineOrders: true, priority: 1, courierPickup: { names: {} } })
      .returning()
    await owner.update(inventoryLevel).set({ onHand: 0 }).where(eq(inventoryLevel.variantId, pad.variantId))
    await owner.insert(inventoryLevel).values({ storeId, variantId: pad.variantId, locationId: mumbai?.id as string, onHand: 20 })
    const splitCart = await twins([[mouse.variantId, 1], [pad.variantId, 2]])
    await both(storeId, [
      { label: 'split by location: mouse + pads KA', cart: splitCart, to: KA },
      { label: 'split by location: tick (snapshot parcels)', cart: splitCart, to: KA, insure: true, again: 0 },
      { label: 'split by location: buyer in MH', cart: await twins([[mouse.variantId, 1], [pad.variantId, 1]]), to: MH },
    ])

    // A pre-order line past stock ships on hold, its own parcel.
    await owner.update(product).set({ preorderEnabled: true, preorderLimit: 10 }).where(eq(product.id, keyboard.productId))
    await owner.update(inventoryLevel).set({ onHand: 0 }).where(eq(inventoryLevel.variantId, keyboard.variantId))
    await both(storeId, [{ label: 'pre-order parcel on hold', cart: await twins([[mouse.variantId, 1], [keyboard.variantId, 1]]), to: KA }])
    await owner.update(product).set({ preorderEnabled: false }).where(eq(product.id, keyboard.productId))
    await owner.update(inventoryLevel).set({ onHand: 50 }).where(eq(inventoryLevel.variantId, keyboard.variantId))
    await owner.delete(inventoryLevel).where(eq(inventoryLevel.locationId, mumbai?.id as string))
    await owner.update(inventoryLevel).set({ onHand: 50 }).where(eq(inventoryLevel.variantId, pad.variantId))
    await owner.update(location).set({ active: false }).where(eq(location.id, mumbai?.id as string))

    // Rules sharing no courier: mice only by Delhivery, pads only by Xpressbees: two parcels.
    await owner.insert(deliveryRouteRule).values([
      { storeId, name: 'Mice by Delhivery', position: 0, config: { target: { kind: 'tags', values: ['mice'] }, routes: [{ carrier: 'delhivery' }] } },
      { storeId, name: 'Pads by Xpressbees', position: 1, config: { target: { kind: 'products', values: [pad.productId] }, routes: [{ carrier: 'xpressbees' }] } },
    ])
    const ruleCart = await twins([[mouse.variantId, 1], [pad.variantId, 1], [keyboard.variantId, 1]])
    await both(storeId, [
      { label: 'split by rule', cart: ruleCart, to: KA },
      { label: 'split by rule: tick (snapshot parcels)', cart: ruleCart, to: KA, insure: true, again: 0 },
    ])
    expect(failed, failed.join('\n')).toEqual([])
  })
})
