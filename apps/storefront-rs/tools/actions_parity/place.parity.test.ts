/**
 * placeOrder in shadow: Rust's plan (`POST checkout/place-plan`, writes nothing) against what the
 * TypeScript core's `placeOrder` really writes, in the TEST database.
 *
 * Each step fills a fresh cart, asks Rust for the plan first (one read-only snapshot, the state
 * TS is about to find, as the storefront's shadow does), then places the order through TS
 * (`placeOrder` never calls a gateway; the providers are `FakePaymentProvider`s) and compares
 * with the storefront's own `comparePlacePlan` (apps/storefront/src/lib/storefront-rs/
 * place-compare.ts). A step TS refuses must be the refusal Rust predicted (same error code). A
 * step Rust hands back (501) must be one the test expects to hand back.
 *
 * Run like cart.parity.test.ts (RS_BIN=<built storefront-rs>).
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
import { asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { addToCart, createCart } from '../../../../packages/core/src/cart/cart'
import { createProduct } from '../../../../packages/core/src/catalog/products'
import type { StoreContext } from '../../../../packages/core/src/context'
import { type PlaceOrderInput, placeOrder } from '../../../../packages/core/src/order/place-order'
import { FakePaymentProvider } from '../../../../packages/core/src/providers/payment'
import {
  comparePlacePlan,
  loadWrittenOrder,
  type PlacePlan,
  planInputOf,
} from '../../../storefront/src/lib/storefront-rs/place-compare'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const PORT = Number(process.env.RS_PORT ?? 4630)
const BASE = `http://127.0.0.1:${PORT}/rs/actions`
const SECRET = 'rs-parity-secret-not-real'

let rust: ChildProcess | null = null
const tally = {
  steps: 0,
  compared: 0,
  fields: 0,
  refusals: 0,
  fallbacks: 0,
  mismatches: 0,
  parcels: 0,
  drafts: 0,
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
      SETTINGS_SECRET: SECRET,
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
  console.log(`PLACE PLAN PARITY ${JSON.stringify(tally)}`)
  for (const p of problems) console.log(`  ${p}`)
  if (process.env.RS_PARITY_OUT)
    appendFileSync(
      process.env.RS_PARITY_OUT,
      `TALLY place ${JSON.stringify(tally)}\n${outcomes.join('\n')}\n${problems.join('\n')}\n`,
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

async function seed(storeFields: Partial<typeof store.$inferInsert> = {}) {
  const [s] = await owner
    .insert(store)
    .values({
      slug: 'rs',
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
  const cable = await make('Cable', 39_900, [[M, 3]])
  await owner.update(variant).set({ taxable: false }).where(eq(variant.id, cable.variantId))
  const keyboard = await make('Keyboard', 899_900, [
    [M, 1],
    [D, 1],
  ])
  await owner.update(product).set({ hsCode: '84716040' }).where(eq(product.id, keyboard.productId))
  return { storeId, M, D, mouse, pad, cable, keyboard }
}
type Seed = Awaited<ReturnType<typeof seed>>

const checkoutFor = (
  who: string,
  over: Partial<NonNullable<PlaceOrderInput['checkout']>> = {},
): NonNullable<PlaceOrderInput['checkout']> => ({
  email: `${who}@example.com`,
  // One phone per shopper: the duplicate check matches on the phone too.
  phone: `98${[...who]
    .reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 100_000_000, 7)
    .toString()
    .padStart(8, '0')}`,
  name: 'Asha Rao',
  address: { line1: '1 Hill Road', city: 'Mumbai', stateCode: 'MH', pincode: '400 001' },
  ...over,
})

async function cartWith(s: Seed, lines: [string, number][], code?: string) {
  return inStore(s.storeId, async (ctx) => {
    const id = await createCart(ctx)
    for (const [v, q] of lines) await addToCart(ctx, id, v, q, { marketId: null })
    if (code) await ctx.tx.execute(`update cart set discount_code = '${code}' where id = '${id}'`)
    return id
  })
}

async function askPlan(storeId: string, input: PlaceOrderInput) {
  const res = await fetch(`${BASE}/checkout/place-plan`, {
    method: 'POST',
    headers: { 'x-store-id': storeId, 'content-type': 'application/json' },
    body: JSON.stringify(planInputOf(input)),
  })
  if (res.status === 501) return { fallback: res.headers.get('x-rs-fallback') ?? '501', plan: null }
  if (res.status !== 200)
    return { fallback: `status ${res.status}: ${await res.text()}`, plan: null }
  return { fallback: null, plan: (await res.json()) as PlacePlan }
}

/** One step: Rust's plan, then TS's order (or refusal), compared. Returns the order id. */
async function step(
  label: string,
  s: Seed,
  input: Omit<PlaceOrderInput, 'cartId'> & { cartId?: string },
  lines: [string, number][],
  opts: { code?: string; fallback?: string } = {},
) {
  tally.steps++
  const cartId = input.cartId ?? (await cartWith(s, lines, opts.code))
  const full = { ...input, cartId } as PlaceOrderInput
  const startedAt = new Date()
  const asked = await askPlan(s.storeId, full)
  if (opts.fallback) {
    tally.fallbacks++
    outcomes.push(`  ${label}: hand-back ${asked.fallback}`)
    if (asked.fallback !== opts.fallback) {
      tally.mismatches++
      problems.push(
        `${label}: expected hand-back "${opts.fallback}", got ${asked.fallback ?? JSON.stringify(asked.plan)}`,
      )
    }
    return null
  }
  if (!asked.plan) {
    tally.mismatches++
    problems.push(`${label}: Rust handed back: ${asked.fallback}`)
    return null
  }
  let placed: { orderId: string } | null = null
  let error: string | null = null
  try {
    placed = await inStore(s.storeId, (ctx) => placeOrder(ctx, full))
  } catch (err) {
    // `DiscountCodeRefused.code` is the typed code, not the error code.
    error =
      err instanceof Error && err.constructor.name === 'DiscountCodeRefused'
        ? 'DISCOUNT_CODE_REFUSED'
        : ((err as { code?: string }).code ?? String(err))
  }
  if (error) {
    tally.refusals++
    outcomes.push(`  ${label}: refused ts=${error} rs=${asked.plan.refused?.code}`)
    if (asked.plan.refused?.code !== error) {
      tally.mismatches++
      problems.push(
        `${label}: TS refused ${error}, Rust planned ${JSON.stringify(asked.plan.refused ?? asked.plan.order)}`,
      )
    }
    return null
  }
  const written = await withStore(app, s.storeId, (tx) =>
    loadWrittenOrder(tx, placed?.orderId as string, startedAt),
  )
  if (!written) throw new Error(`${label}: order not found`)
  tally.compared++
  outcomes.push(
    `  ${label}: ${written.order.status} total=${written.order.totalPaise} parcels=${written.parcels.length} reused=${written.reused} outbox=${written.outbox.join('+')}`,
  )
  tally.fields +=
    Object.keys(written.order).length + written.lines.length + written.parcels.length + 4
  tally.parcels += written.parcels.length
  if (written.order.status === 'draft') tally.drafts++
  const diffs = comparePlacePlan(asked.plan, written)
  if (diffs.length) {
    tally.mismatches += diffs.length
    for (const d of diffs) problems.push(`${label}: ${d.field}\n      ts=${d.ts}\n      rs=${d.rs}`)
  }
  return placed?.orderId ?? null
}

describe('place plan parity', () => {
  it('runs every step', async () => {
    let s = await seed()
    // Cash on delivery: an order at once, from Mumbai, order.placed.
    await step('cod one line', s, { paymentProvider: COD, checkout: checkoutFor('a') }, [
      [s.mouse.variantId, 2],
    ])
    // Online: kept as a checkout draft, no parcels, nothing announced.
    await step('online draft', s, { paymentProvider: ONLINE, checkout: checkoutFor('b') }, [
      [s.mouse.variantId, 1],
    ])
    // The same items again from the same shopper: their open draft is written again.
    await step(
      'online same items again',
      s,
      { paymentProvider: ONLINE, checkout: checkoutFor('b') },
      [[s.mouse.variantId, 1]],
    )
    // Transfer: a draft and "how to pay" event.
    await step(
      'manual transfer draft',
      s,
      { paymentProvider: MANUAL, checkout: checkoutFor('c') },
      [[s.cable.variantId, 1]],
    )
    // Two locations: the pad only in Delhi, the mouse in Mumbai (two parcels, inter-state GST).
    await step('cod two parcels', s, { paymentProvider: COD, checkout: checkoutFor('d') }, [
      [s.mouse.variantId, 1],
      [s.pad.variantId, 2],
    ])
    // Delhi buyer: Delhi first.
    await step(
      'cod delhi buyer',
      s,
      {
        paymentProvider: COD,
        checkout: checkoutFor('e', {
          address: { line1: 'x', city: 'Delhi', stateCode: 'DL', pincode: '110001' },
        }),
      },
      [
        [s.mouse.variantId, 1],
        [s.keyboard.variantId, 1],
      ],
    )
    // Needs both locations' keyboards: split one line across two parcels.
    await step('cod split one line', s, { paymentProvider: COD, checkout: checkoutFor('f') }, [
      [s.keyboard.variantId, 2],
    ])
    // Untaxed and HSN lines, courier request, a note the store did not turn on.
    await step(
      'cod untaxed + courier request',
      s,
      {
        paymentProvider: COD,
        checkout: checkoutFor('g', { courierRequest: '  DTDC   please ', note: 'ring twice' }),
      },
      [
        [s.cable.variantId, 1],
        [s.mouse.variantId, 1],
      ],
    )
    // Already ordered (placed): asked again without "order again".
    await step('cod placed again', s, { paymentProvider: COD, checkout: checkoutFor('a') }, [
      [s.mouse.variantId, 2],
    ])
    await step(
      'cod placed again, order again',
      s,
      { paymentProvider: COD, checkout: checkoutFor('a'), orderAgain: true },
      [[s.mouse.variantId, 2]],
    )
    // The unpaid draft's items paid by COD: the draft is closed, an order at once.
    await step('cod after own draft', s, { paymentProvider: COD, checkout: checkoutFor('b') }, [
      [s.mouse.variantId, 1],
    ])
    // Out of stock everywhere.
    await step('out of stock', s, { paymentProvider: COD, checkout: checkoutFor('h') }, [
      [s.cable.variantId, 9],
    ])
    // Bad PIN code, bad phone, no email.
    await step(
      'bad pincode',
      s,
      {
        paymentProvider: COD,
        checkout: checkoutFor('i', {
          address: { line1: 'x', city: 'y', stateCode: 'MH', pincode: '012' },
        }),
      },
      [[s.mouse.variantId, 1]],
    )
    await step(
      'bad phone',
      s,
      { paymentProvider: COD, checkout: checkoutFor('j', { phone: '12345' }) },
      [[s.mouse.variantId, 1]],
    )
    await step('no email', s, { paymentProvider: COD, checkout: checkoutFor('k', { email: '' }) }, [
      [s.mouse.variantId, 1],
    ])
    // The shown total was lower than the charge.
    await step(
      'total went up',
      s,
      {
        paymentProvider: COD,
        checkout: checkoutFor('l'),
        shownTotal: { totalPaise: 100, payNowPaise: 100 },
      },
      [[s.mouse.variantId, 1]],
    )
    await step(
      'shown total fine',
      s,
      {
        paymentProvider: COD,
        checkout: checkoutFor('m'),
        shownTotal: { totalPaise: 499_900, payNowPaise: 499_900 },
      },
      [[s.mouse.variantId, 1]],
    )
    // Hand-backs.
    await step(
      'gift card spent',
      s,
      {
        paymentProvider: ONLINE,
        checkout: checkoutFor('n'),
        giftCardIds: ['0199a000-0000-7000-8000-000000000001'],
      },
      [[s.mouse.variantId, 1]],
      { fallback: 'gift cards spent' },
    )
    await step(
      'abroad',
      s,
      {
        paymentProvider: ONLINE,
        checkout: checkoutFor('o', {
          address: {
            line1: 'x',
            city: 'Dubai',
            stateCode: 'DU',
            pincode: '00000',
            countryCode: 'AE',
          },
        }),
      },
      [[s.mouse.variantId, 1]],
      { fallback: 'address abroad' },
    )
    await owner
      .update(product)
      .set({ preorderEnabled: true })
      .where(eq(product.id, s.cable.productId))
    await step(
      'pre-order line',
      s,
      { paymentProvider: COD, checkout: checkoutFor('p') },
      [[s.cable.variantId, 1]],
      { fallback: 'pre-order lines' },
    )

    // Settings: COD fee, UPI discount, drafts off, minimum order, cart limit, hidden COD, zones, codes.
    s = await seedSettings()
    await step('cod fee + zone rate', s, { paymentProvider: COD, checkout: checkoutFor('a') }, [
      [s.mouse.variantId, 1],
    ])
    await step(
      'online no drafts, percent discount method',
      s,
      { paymentProvider: ONLINE, checkout: checkoutFor('b') },
      [[s.pad.variantId, 1]],
    )
    await step(
      'online express rate picked',
      s,
      {
        paymentProvider: ONLINE,
        checkout: checkoutFor('c'),
        shippingRateId: await rateId(s.storeId, 'Express'),
      },
      [[s.mouse.variantId, 1]],
    )
    await step(
      'unknown rate',
      s,
      {
        paymentProvider: ONLINE,
        checkout: checkoutFor('c2'),
        shippingRateId: '0199a000-0000-7000-8000-00000000abcd',
      },
      [[s.mouse.variantId, 1]],
    )
    await step(
      'code 10% + free shipping',
      s,
      { paymentProvider: COD, checkout: checkoutFor('d') },
      [
        [s.mouse.variantId, 1],
        [s.cable.variantId, 1],
      ],
      { code: 'SAVE10' },
    )
    await step(
      'code typed in input',
      s,
      { paymentProvider: COD, checkout: checkoutFor('d2'), discountCode: 'SHIPFREE' },
      [[s.mouse.variantId, 1]],
    )
    await step(
      'unknown code',
      s,
      { paymentProvider: COD, checkout: checkoutFor('e'), discountCode: 'NOPE' },
      [[s.mouse.variantId, 1]],
    )
    await step('below minimum', s, { paymentProvider: ONLINE, checkout: checkoutFor('f') }, [
      [s.cable.variantId, 1],
    ])
    await step('over cart limit', s, { paymentProvider: ONLINE, checkout: checkoutFor('g') }, [
      [s.mouse.variantId, 4],
    ])
    await step('cod hidden above value', s, { paymentProvider: COD, checkout: checkoutFor('h') }, [
      [s.keyboard.variantId, 2],
    ])
    await step(
      'cod blocked pin',
      s,
      {
        paymentProvider: COD,
        checkout: checkoutFor('i', {
          address: { line1: 'x', city: 'Pune', stateCode: 'MH', pincode: '411001' },
        }),
      },
      [[s.mouse.variantId, 1]],
    )
    await step(
      'no zone covers KA',
      s,
      {
        paymentProvider: COD,
        checkout: checkoutFor('j', {
          address: { line1: 'x', city: 'Bengaluru', stateCode: 'KA', pincode: '560001' },
        }),
      },
      [[s.mouse.variantId, 1]],
    )
    await step('manual no drafts', s, { paymentProvider: MANUAL, checkout: checkoutFor('k') }, [
      [s.pad.variantId, 1],
    ])
    // The unpaid cap: drafts are off here, so open unpaid online orders count (5 an hour).
    const baskets: [string, number][][] = [
      [[s.mouse.variantId, 1]],
      [[s.pad.variantId, 1]],
      [
        [s.mouse.variantId, 1],
        [s.pad.variantId, 1],
      ],
      [[s.mouse.variantId, 2]],
      [[s.pad.variantId, 2]],
      [
        [s.mouse.variantId, 1],
        [s.pad.variantId, 2],
      ],
    ]
    for (const [n, basket] of baskets.entries()) {
      await step(
        `unpaid ${n + 1}`,
        s,
        { paymentProvider: ONLINE, checkout: checkoutFor('cap'), checkoutDeviceId: 'dev-1' },
        basket,
      )
    }

    // Composition scheme store: no GST anywhere.
    const c = await seed({
      slug: 'comp',
      apps: { installed: [], settings: { core: { tax: { composition: true } } } },
    })
    await step('composition', c, { paymentProvider: COD, checkout: checkoutFor('a') }, [
      [c.mouse.variantId, 1],
      [c.pad.variantId, 1],
    ])

    expect(problems).toEqual([])
  })
})

async function rateId(storeId: string, name: string) {
  const [r] = await owner.select().from(shippingRate).where(eq(shippingRate.name, name))
  if (!r || r.storeId !== storeId) throw new Error('rate')
  return r.id
}

async function seedSettings() {
  const s = await seed({
    slug: 'settings',
    payments: {
      adjustments: {
        cod: { type: 'fixed', value: 4900, label: 'COD fee' },
        razorpay: { type: 'percent', value: -200, label: 'Prepaid 2% off' },
      },
      unpaidAsDrafts: 'off',
      methodRules: [
        { id: 'big', name: 'No COD on big orders', methods: ['cod'], totalAbovePaise: 1_500_000 },
      ],
    },
    preferences: {
      checkout: {
        minimumOrderPaise: 50_000,
        cartLimit: { maxPerProduct: 3 },
        cod: { blockedPincodes: ['411001'] },
      },
    },
  })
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
  ] as (typeof discount.$inferInsert)[])
  return s
}
