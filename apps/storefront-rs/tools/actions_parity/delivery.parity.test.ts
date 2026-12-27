/**
 * The database side of checkout's delivery quote, TS core vs Rust, on fresh fixtures in the
 * TEST database (step 1 and 2 of docs/actions-plan.md "what is left"):
 *
 * - `activeDeliveryConfig` (options, rules and route settings through their zod schemas, the
 *   Protect card, layout, `version`): fixed cases plus seeded random rows (valid, trimmed,
 *   out of range, wrong types, numeric record keys), compared whole and by version hash.
 * - `quoteCartShipping` as `checkoutDelivery` calls it: profiles (product and variant
 *   placement), zones by state / PIN rule / exclude / rest of India / abroad / rest of world,
 *   markets, bands by value and weight, free above, COD fee, local delivery and pickup,
 *   free-shipping codes with and without a cap, gift cards and no-shipping lines.
 * - `toShippingPolicy`, `cartLineKeys` + `cartKeyOf`, `cartParcelFor` (boxes, packing,
 *   volumetric), `cartItemFacts`.
 *
 * Rust answers `POST /rs/actions/checkout/delivery-facts`. Run like cart.parity.test.ts.
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import {
  collection,
  collectionProduct,
  createDb,
  deliveryOption,
  deliveryRouteRule,
  deliveryRouteSetting,
  discount,
  inventoryLevel,
  location,
  market,
  marketRegion,
  product,
  shippingProfile,
  shippingProfileProduct,
  shippingProfileVariant,
  shippingRate,
  shippingZone,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addToCart, createCart } from '../../../../packages/core/src/cart/cart'
import { createProduct } from '../../../../packages/core/src/catalog/products'
import type { StoreContext } from '../../../../packages/core/src/context'
import { setCartDiscountCode } from '../../../../packages/core/src/discounts/resolve'
import { cartKeyOf } from '../../../../packages/core/src/shipping/delivery-options/checkout'
import {
  activeDeliveryConfig,
  cartItemFacts,
  cartLineKeys,
  cartParcelFor,
} from '../../../../packages/core/src/shipping/delivery-options/service'
import { quoteCartShipping } from '../../../../packages/core/src/shipping/profiles-service'
import { parseShippingSettings, toShippingPolicy } from '../../../../packages/core/src/shipping/settings'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const PORT = Number(process.env.RS_PORT ?? 4630)
const BASE = `http://127.0.0.1:${PORT}/rs/actions`
const SECRET = 'rs-parity-secret-not-real'

let rust: ChildProcess | null = null
const tally = { steps: 0, configs: 0, options: 0, rules: 0, settings: 0, quotes: 0, mismatches: 0 }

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
  console.log(`DELIVERY FACTS PARITY ${JSON.stringify(tally)}`)
  if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `TALLY delivery ${JSON.stringify(tally)}\n`)
  await owner.$client.end()
  await app.$client.end()
})

const inStore = <T>(storeId: string, fn: (ctx: StoreContext) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx }))

type To = { pincode: string; stateCode: string; countryCode?: string }

/** What `checkoutDelivery` reads before asking couriers, from the TS core. */
async function tsFacts(storeId: string, cartId: string, to: To) {
  return inStore(storeId, async (ctx) => {
    const config = await activeDeliveryConfig(ctx.tx, storeId)
    const { afterDiscount: _, ...zone } = await quoteCartShipping(ctx, cartId, to)
    const [s] = await owner.select({ shipping: store.shipping }).from(store).where(eq(store.id, storeId))
    const settings = parseShippingSettings(s?.shipping)
    const lines = await cartLineKeys(ctx.tx, cartId)
    const parcel = await cartParcelFor(ctx.tx, lines, settings.boxPresets)
    const items = await cartItemFacts(
      ctx.tx,
      lines.map((l) => l.variantId),
    )
    return {
      config,
      zone,
      policy: toShippingPolicy(settings),
      cartKey: zone.measure ? cartKeyOf(lines, zone.measure.valuePaise) : null,
      lines,
      parcel,
      items,
    }
  })
}

async function rsFacts(storeId: string, cartId: string, to: To) {
  const res = await fetch(`${BASE}/checkout/delivery-facts`, {
    method: 'POST',
    headers: { 'x-store-id': storeId, 'content-type': 'application/json', cookie: `wc_cart=${cartId}` },
    body: JSON.stringify(to),
  })
  const text = await res.text()
  if (res.status !== 200) throw new Error(`rust ${res.status}: ${text}`)
  return { text, json: JSON.parse(text) }
}

/** Same facts both sides; the config's JSON text must hash the same (`version`). */
async function compare(label: string, storeId: string, cartId: string, to: To) {
  const ts = await tsFacts(storeId, cartId, to)
  const rs = await rsFacts(storeId, cartId, to)
  tally.steps++
  tally.quotes++
  if (ts.config) {
    tally.configs++
    tally.options += ts.config.options.length
    tally.rules += ts.config.rules.length
    tally.settings += ts.config.routeSettings.length
  }
  if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `${JSON.stringify({ label, ts, rs: rs.json })}\n`)
  try {
    expect(rs.json, label).toEqual(JSON.parse(JSON.stringify(ts)))
    expect(rs.json.config?.version ?? null, `${label} version`).toBe(ts.config?.version ?? null)
  } catch (e) {
    tally.mismatches++
    throw e
  }
}

async function makeStore(fields: Partial<typeof store.$inferInsert> = {}) {
  const [s] = await owner
    .insert(store)
    .values({ slug: `rs${Math.floor(Math.random() * 1e9)}`, name: 'RS', address: { state: 'Maharashtra', pincode: '400001' }, ...fields })
    .returning()
  return s?.id as string
}

async function makeVariant(storeId: string, title: string, price: number, v: Partial<typeof variant.$inferInsert> = {}) {
  const id = await inStore(storeId, ({ tx }) =>
    createProduct(tx, storeId, { title, status: 'active', options: [], variants: [{ optionValues: [], pricePaise: price }] }),
  )
  const [row] = await owner.select().from(variant).where(eq(variant.productId, id)).orderBy(asc(variant.position))
  const variantId = row?.id as string
  await owner.insert(inventoryLevel).values({ storeId, variantId, onHand: 500 }).onConflictDoNothing()
  await owner.update(inventoryLevel).set({ onHand: 500 }).where(eq(inventoryLevel.variantId, variantId))
  if (Object.keys(v).length) await owner.update(variant).set(v).where(eq(variant.id, variantId))
  return { productId: id, variantId }
}

async function cartOf(storeId: string, lines: [string, number][], code?: string) {
  return inStore(storeId, async (ctx) => {
    const id = await createCart(ctx)
    for (const [v, q] of lines) await addToCart(ctx, id, v, q, { marketId: null })
    if (code) await setCartDiscountCode(ctx, id, code)
    return id
  })
}

const SHIPPING = {
  enabled: ['delhivery', 'shiprocket'],
  inactive: ['shiprocket'],
  policy: { originPincode: '400070', cutoff: '15:30', holidays: ['01-26'] },
  boxPresets: [
    { id: 'small', name: 'Small', lengthCm: 20, widthCm: 15, heightCm: 5, weightGrams: 120 },
    { id: 'big', name: 'Big', lengthCm: 45, widthCm: 35, heightCm: 12.5, weightGrams: 400, isDefault: true },
    { id: 'flat', name: 'Flat', kind: 'envelope', lengthCm: 30, widthCm: 25, heightCm: 1, weightGrams: 30, costPaise: 500 },
  ],
}

describe('zone rates, parcels and facts', () => {
  it('profiles, zones, local options, codes, parcels', async () => {
    await resetDb(owner)
    const storeId = await makeStore({ shipping: SHIPPING })
    const pad = await makeVariant(storeId, 'Pad', 249_900, { weightGrams: 350, boxPresetId: 'small' })
    const mouse = await makeVariant(storeId, 'Mouse', 549_900, { weightGrams: 90 })
    const desk = await makeVariant(storeId, 'Desk mat', 199_900, { weightGrams: 900, packageLengthCm: 90, packageWidthCm: 40, packageHeightCm: 8 })
    const keyboard = await makeVariant(storeId, 'Keyboard', 1_299_900, { weightGrams: 1400 })
    const noWeight = await makeVariant(storeId, 'Stickers', 9_900)
    const service = await makeVariant(storeId, 'Setup service', 50_000, { requiresShipping: false })
    const gift = await makeVariant(storeId, 'Gift card', 100_000)
    await owner.update(product).set({ isGiftCard: true }).where(eq(product.id, gift.productId))
    await owner.update(product).set({ tags: ['glass', 'fragile'], productType: 'Mousepad', categoryId: 'el-3' }).where(eq(product.id, pad.productId))
    const [col] = await owner.insert(collection).values({ storeId, title: 'Desk', handle: 'desk' }).returning()
    await owner.insert(collectionProduct).values([
      { storeId, collectionId: col?.id as string, productId: pad.productId },
      { storeId, collectionId: col?.id as string, productId: desk.productId },
    ])

    const [general] = await owner.insert(shippingProfile).values({ storeId, name: 'General', isDefault: true, position: 0 }).returning()
    const [heavy] = await owner.insert(shippingProfile).values({ storeId, name: 'Heavy', position: 1 }).returning()
    const [fragile] = await owner.insert(shippingProfile).values({ storeId, name: 'Fragile', position: 2 }).returning()
    await owner.insert(shippingProfileProduct).values({ storeId, profileId: heavy?.id as string, productId: keyboard.productId })
    await owner.insert(shippingProfileVariant).values({ storeId, profileId: fragile?.id as string, variantId: pad.variantId })
    const zone = async (profileId: string | null, z: Partial<typeof shippingZone.$inferInsert>, rates: Partial<typeof shippingRate.$inferInsert>[]) => {
      const [row] = await owner
        .insert(shippingZone)
        .values({ storeId, profileId, name: z.name ?? 'Zone', ...z })
        .returning()
      for (const [i, r] of rates.entries()) {
        await owner.insert(shippingRate).values({ storeId, zoneId: row?.id as string, name: `Rate ${i}`, position: i, ...r })
      }
    }
    const g = general?.id as string
    await zone(g, { name: 'Maharashtra', stateCodes: ['MH'], position: 0 }, [
      { name: 'Standard', pricePaise: 4900, freeAbovePaise: 99_900, codSurchargePaise: 2500, minTransitDays: 2, maxTransitDays: 4 },
      { name: 'Express', pricePaise: 9900, minTransitDays: 1, maxTransitDays: 2 },
      { name: 'Heavy goods', condition: 'weight', minValue: 2000, maxValue: null, pricePaise: 19_900 },
    ])
    await zone(g, { name: 'Mumbai city', pincodeRules: [{ pattern: '400*', mode: 'include' }, { pattern: '400099', mode: 'exclude' }], position: 1 }, [
      { name: 'Standard', pricePaise: 2900 },
      { name: 'Same day', condition: 'order_value', minValue: 50_000, maxValue: 2_000_000, pricePaise: 14_900 },
    ])
    await zone(g, { name: 'Empty', stateCodes: ['KA'], position: 2 }, [])
    await zone(g, { name: 'Rest of India', position: 3 }, [{ name: 'Standard', pricePaise: 7900, freeAbovePaise: 199_900 }])
    await zone(g, { name: 'Abroad', countryCodes: ['US', 'AE'], position: 4 }, [
      { name: 'International', pricePaise: 149_900 },
      { name: 'Courier', pricePaise: 0, courierAppId: 'shipglobal' },
    ])
    await zone(g, { name: 'World', countryCodes: ['*'], position: 5 }, [{ name: 'World', pricePaise: 249_900 }])
    await zone(heavy?.id as string, { name: 'Heavy India', position: 0 }, [
      { name: 'Standard', pricePaise: 14_900 },
      { name: 'Express', pricePaise: 29_900, minTransitDays: 1, maxTransitDays: 3, codSurchargePaise: 5000 },
    ])
    await zone(fragile?.id as string, { name: 'Fragile MH', stateCodes: ['MH', 'GJ'], position: 0 }, [{ name: 'Careful', pricePaise: 6900 }])

    await owner.insert(location).values([
      {
        storeId,
        name: 'Andheri',
        localDelivery: { enabled: true, pincodes: ['400053', '4000*'], pricePaise: 3000, minOrderPaise: 50_000, freeAbovePaise: 300_000, instructions: ' Call ' },
        storePickup: { enabled: true, readyIn: 'Ready in 2 hours', instructions: 'Gate 2' },
      },
      { storeId, name: 'Pune', localDelivery: { enabled: true, pincodes: ['411*'], pricePaise: 2000 }, storePickup: { enabled: false } },
      { storeId, name: 'Closed', active: false, storePickup: { enabled: true } },
      { storeId, name: 'Broken', localDelivery: { enabled: true, pincodes: [] }, storePickup: { enabled: true, readyIn: 5 } },
    ] as (typeof location.$inferInsert)[])
    const [m] = await owner.insert(market).values({ storeId, name: 'Gulf', handle: 'gulf', currency: 'AED' }).returning()
    await owner.insert(marketRegion).values({ storeId, marketId: m?.id as string, countryCode: 'AE' })
    await owner.insert(discount).values([
      { storeId, kind: 'code', title: 'Ship free', code: 'SHIPFREE', type: 'shipping', method: 'free_shipping', value: 0 },
      { storeId, kind: 'code', title: 'Ship capped', code: 'SHIPCAP', type: 'shipping', method: 'free_shipping', value: 0, maxShippingPaise: 5000 },
      { storeId, kind: 'code', title: 'Ten', code: 'TEN', type: 'order', method: 'percent', value: 1000 },
    ] as (typeof discount.$inferInsert)[])

    const carts: [string, [string, number][], string?][] = [
      ['one pad', [[pad.variantId, 1]]],
      ['mouse + desk', [[mouse.variantId, 1], [desk.variantId, 2]]],
      ['keyboard + mouse', [[keyboard.variantId, 1], [mouse.variantId, 2]]],
      ['three profiles', [[keyboard.variantId, 1], [mouse.variantId, 1], [pad.variantId, 3]]],
      ['no weight', [[noWeight.variantId, 4], [mouse.variantId, 1]]],
      ['service + mouse', [[service.variantId, 1], [mouse.variantId, 1]]],
      ['gift only', [[gift.variantId, 1]]],
      ['service only', [[service.variantId, 2]]],
      ['free shipping code', [[mouse.variantId, 1], [keyboard.variantId, 1]], 'SHIPFREE'],
      ['capped free shipping', [[pad.variantId, 1], [keyboard.variantId, 1]], 'SHIPCAP'],
      ['ten percent', [[desk.variantId, 3], [pad.variantId, 1]], 'TEN'],
      ['gift + pad', [[gift.variantId, 1], [pad.variantId, 2]]],
      ['empty', []],
    ]
    const places: To[] = [
      { pincode: '400053', stateCode: 'MH' },
      { pincode: '400099', stateCode: 'MH' },
      { pincode: '400 001', stateCode: 'mh' },
      { pincode: '411001', stateCode: 'MH' },
      { pincode: '560001', stateCode: 'KA' },
      { pincode: '380001', stateCode: 'GJ' },
      { pincode: '110001', stateCode: 'DL' },
      { pincode: '10001', stateCode: '', countryCode: 'US' },
      { pincode: '00000', stateCode: '', countryCode: 'ae' },
      { pincode: 'SW1A', stateCode: '', countryCode: 'GB' },
    ]
    for (const [label, lines, code] of carts) {
      const cartId = await cartOf(storeId, lines, code)
      for (const to of places) await compare(`${label} -> ${JSON.stringify(to)}`, storeId, cartId, to)
    }

    // The same carts with no markets, no profiles placed and no locations.
    await owner.delete(market).where(eq(market.storeId, storeId))
    await owner.update(location).set({ localDelivery: null, storePickup: null }).where(eq(location.storeId, storeId))
    await owner.delete(shippingProfileVariant).where(eq(shippingProfileVariant.storeId, storeId))
    const cartId = await cartOf(storeId, [[pad.variantId, 1], [keyboard.variantId, 1]])
    for (const to of places) await compare(`no markets -> ${JSON.stringify(to)}`, storeId, cartId, to)
    // A store with no zones at all, and broken shipping settings (every default).
    await owner.delete(shippingZone).where(eq(shippingZone.storeId, storeId))
    await owner.update(store).set({ shipping: { ...SHIPPING, boxPresets: [{ id: 'x', name: '' }] } }).where(eq(store.id, storeId))
    for (const to of places.slice(0, 3)) await compare(`no zones -> ${JSON.stringify(to)}`, storeId, cartId, to)
  })
})

// ---------- the config ----------

/** A seeded random number source (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function makers(r: () => number) {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T
  const maybe = <T>(p: number, v: () => T): T | undefined => (r() < p ? v() : undefined)
  const junk = () => pick([null, 'x', -1, 1.5, true, [], {}, '  ', 10_000_001, 'ANY'])
  const paise = () => (r() < 0.97 ? Math.floor(r() * 500_000) : junk())
  const str = (max: number) =>
    r() < 0.97 ? (r() < 0.8 ? pick(['Standard', ' Express ', 'delhivery', 'bluedart', ' x ', 'Ünïcode ✓']) : pick(['a'.repeat(max), 'b'.repeat(max + 1), ''])) : junk()
  const sel = () =>
    r() < 0.97
      ? { carrier: r() < 0.85 ? pick(['delhivery', ' bluedart ', 'dtdc', 'ekart']) : str(40), ...maybe(0.6, () => ({ channel: pick(['direct', 'aggregator', 'shiprocket', ' any ', 'direct', '']) })), ...maybe(0.6, () => ({ speed: pick(['any', 'standard', 'express', 'express', 'air']) })), ...maybe(0.3, () => ({ serviceId: pick([null, 'svc-1', ' s ', null, 'svc-2', 'x'.repeat(65)]) })), ...maybe(0.1, () => ({ extra: 1 })) }
      : junk()
  const sels = (min: number) => (r() < 0.97 ? Array.from({ length: Math.floor(r() * 3) + min }, sel) : junk())
  const option = () => {
    const o: Record<string, unknown> = {}
    const put = (k: string, v: () => unknown, p = 0.35) => {
      if (r() < p) o[k] = v()
    }
    put('description', () => pick([null, ' Fast ', 'd'.repeat(161), 7]))
    put('speed', () => pick(['standard', 'express', 'express', 'standard', 'sameday']))
    put('routes', () => pick([{ mode: 'any' }, { mode: 'allow', selectors: sels(1) }, { mode: 'exclude', selectors: sels(0) }, { mode: 'any', selectors: [] }, 'any']))
    put('strategy', () => pick(['cheapest', 'fastest', 'slowest']))
    put('preferDirectWithinPaise', () => pick([null, paise()]))
    put('preferCarrier', () => pick([null, ' delhivery ', '', 'x'.repeat(41)]))
    put('price', () => ({
      ...maybe(0.6, () => ({ source: pick(['route', 'zone', 'free', 'other']) })),
      ...maybe(0.5, () => ({ markupPaise: paise() })),
      ...maybe(0.5, () => ({ markupPercent: pick([0, 12.5, 100, 101, 0.0000001, 33.333]) })),
      ...maybe(0.4, () => ({ freeAbovePaise: pick([null, paise()]) })),
      ...maybe(0.3, () => ({ minPaise: paise(), maxPaise: pick([null, paise()]) })),
      ...maybe(0.5, () => ({ rounding: pick(['nine', 'fifty', 'ten', 'off', 'up']) })),
    }))
    put('insurance', () => ({ ...maybe(0.7, () => ({ default: pick(['on', 'off', 'yes']) })), ...maybe(0.5, () => ({ onlyAbovePaise: pick([null, paise()]) })) }))
    put('eta', () => ({
      ...maybe(0.5, () => ({ source: pick(['route', 'fixed']) })),
      ...maybe(0.4, () => ({ fixedMinDays: pick([null, 1, 60, 61, 2.5]), fixedMaxDays: pick([3, null]) })),
      ...maybe(0.5, () => ({ bufferDays: pick([0, 2, -1]) })),
      ...maybe(0.5, () => ({ processingDays: pick([1, 0]) })),
      ...maybe(0.3, () => ({ maxDays: pick([null, 7]) })),
    }))
    put('cod', () => ({ ...maybe(0.6, () => ({ mode: pick(['prepaid_only', 'allowed', 'never']) })), ...maybe(0.6, () => ({ fee: pick(['included', 'separate']) })) }))
    put('couriers', () => ({
      ...maybe(0.5, () => ({ show: pick(['one', 'list']) })),
      ...maybe(0.5, () => ({ max: pick([null, 1, 3, 20, 21, 0]) })),
      ...maybe(0.4, () => ({ roundTo9: pick([true, false, 'no']) })),
      ...maybe(0.3, () => ({ hideSlowerDearer: r() < 0.5 })),
      ...maybe(0.3, () => ({ showNames: r() < 0.5 })),
      ...maybe(0.4, () => ({ allow: pick([null, ['delhivery:standard', ' bluedart:express '], [], [''], ['x'.repeat(81)]]) })),
      ...maybe(0.4, () => ({ known: pick([['a:standard'], [], [' b ']]) })),
      ...maybe(0.5, () => ({ extra: pick(['difference', 'full', 'none', 'own', 'more']) })),
    }))
    put('enabled', () => pick([true, false, 'yes']), 0.4)
    put('name', () => 'ignored, the row name wins', 0.1)
    put('unknownKey', () => ({ deep: 1 }), 0.1)
    return o
  }
  const rule = () => {
    const kind = pick(['products', 'products', 'collections', 'tags', 'types', 'all', 'all', 'brand'])
    const o: Record<string, unknown> = {
      target: r() < 0.97 ? { kind, values: kind === 'all' && r() < 0.7 ? [] : pick([[' a ', 'b'], ['p1'], ['p1', 'p2'], [], ['x'.repeat(121)]]), ...maybe(0.4, () => ({ variants: pick([{ p1: ['v1', ' v2 '] }, { '12': ['v'], '3': ['w'], b: ['x'], aa: ['y'] }, { p: [] }, { ' p ': ['v'] }]) })) } : junk(),
      routes: sels(1),
    }
    const put = (k: string, v: () => unknown, p = 0.4) => {
      if (r() < p) o[k] = v()
    }
    put('optionIds', () => pick(['all', ['o1'], [], ['o1', ''], 'some']))
    put('defaultRoute', () => pick([null, sel()]))
    put('forceRoute', () => pick([true, false, 1]))
    put('alternatives', () => sels(0))
    put('insurance', () => pick(['follow_option', 'required', 'never']))
    put('price', () =>
      pick([
        { mode: 'free' },
        { mode: 'fixed', fixedPaise: paise() },
        { mode: 'fixed' },
        { mode: 'option', packingPaise: paise(), freeAbovePaise: pick([null, 99_900]) },
        { mode: 'fixed', fixedPaise: 9900, courierPaise: pick([{ delhivery: 9900, bluedart: 13_900 }, { ' dtdc ': 100 }, { '7': 5, a: 1 }, { x: -1 }]) },
        {},
      ]),
    )
    put('enabled', () => pick([true, false]), 0.3)
    return o
  }
  const setting = (i: number) => ({
    key: `carrier:c${i}|channel:direct`,
    insures: pick([null, true, false]),
    insuranceBps: pick([null, 150, 7, 25]),
    insuranceMinPaise: pick([null, 2500]),
    costCard: pick([null, { firstHalfKgPaise: 4000 }, { firstHalfKgPaise: 4000, extraHalfKgPaise: 3000, codFeePaise: 3500 }, { firstHalfKgPaise: -1 }, { extraHalfKgPaise: 1 }, 'x']),
    enabled: r() < 0.8,
    showName: pick([null, true, false]),
  })
  const protect = () =>
    pick([
      undefined,
      null,
      {},
      { ratesBps: { computers: 30, electronics: 40 }, typeOverrides: [{ productType: ' Glasspads ', category: 'computers' }], couriers: { shiprocket: { coverCapPaise: 100_000, coversFragile: false } } },
      { ratesBps: { spaceships: 1 } },
      { ratesBps: { toys: 1001 } },
      { typeOverrides: [{ productType: '', category: 'toys' }] },
      { couriers: { delhivery: {} , rapidshyp: { deductibleBps: 50, extra: 1 } } },
      'bad',
    ])
  return { option, rule, setting, protect, pick }
}

describe('delivery config', () => {
  it('fixed and random option, rule and setting rows', async () => {
    await resetDb(owner)
    const storeId = await makeStore({ shipping: SHIPPING })
    const pad = await makeVariant(storeId, 'Pad', 249_900, { weightGrams: 350 })
    const cartId = await cartOf(storeId, [[pad.variantId, 1]])
    const to = { pincode: '400053', stateCode: 'MH' }
    // Not installed: null whatever the rows say.
    await owner.insert(deliveryOption).values({ storeId, name: 'Standard', config: {}, position: 0 })
    await compare('not installed', storeId, cartId, to)
    await owner.update(store).set({ apps: { installed: ['delivery-options'] } }).where(eq(store.id, storeId))
    await compare('installed, preset defaults', storeId, cartId, to)
    await owner.update(deliveryOption).set({ config: { enabled: false } }).where(eq(deliveryOption.storeId, storeId))
    await compare('every option off', storeId, cartId, to)
    await owner.update(store).set({ apps: { installed: 'delivery-options' } }).where(eq(store.id, storeId))
    await compare('malformed apps', storeId, cartId, to)

    const seeds = Number(process.env.DELIVERY_CONFIG_ROUNDS ?? 60)
    for (let round = 0; round < seeds; round++) {
      const r = rng(20261224 + round)
      const m = makers(r)
      await owner.delete(deliveryOption).where(eq(deliveryOption.storeId, storeId))
      await owner.delete(deliveryRouteRule).where(eq(deliveryRouteRule.storeId, storeId))
      await owner.delete(deliveryRouteSetting).where(eq(deliveryRouteSetting.storeId, storeId))
      // Always one valid enabled option, so the config is active.
      await owner.insert(deliveryOption).values({ storeId, name: ' Standard ', config: { speed: 'standard' }, position: 0 })
      const n = 2 + Math.floor(r() * 8)
      for (let i = 0; i < n; i++) {
        await owner.insert(deliveryOption).values({ storeId, name: m.pick(['Express', ' Fast ', '', 'n'.repeat(61), 'Std']), config: m.option(), position: Math.floor(r() * 4) })
        await owner.insert(deliveryRouteRule).values({ storeId, name: m.pick(['Mice by Air', ' Rule ', '', 'r'.repeat(81)]), config: m.rule(), position: Math.floor(r() * 4) })
      }
      for (let i = 0; i < 1 + Math.floor(r() * 4); i++) await owner.insert(deliveryRouteSetting).values({ storeId, ...m.setting(i) })
      const own: Record<string, unknown> = {}
      const p = m.protect()
      if (p !== undefined) own.protect = p
      const layout = m.pick([undefined, 'list', 'fixed', 3])
      if (layout !== undefined) own.layout = layout
      const apps = m.pick([
        { installed: ['delivery-options'], settings: { 'delivery-options': own, other: { a: 1 } } },
        { installed: ['x', 'delivery-options'], settings: { 'delivery-options': own } },
        { installed: ['delivery-options'] },
        { installed: ['delivery-options'], settings: { 'delivery-options': m.pick([null, 'x', [1]]) } },
      ])
      await owner.update(store).set({ apps }).where(eq(store.id, storeId))
      await compare(`random config ${round}`, storeId, cartId, to)
    }
  })
})
