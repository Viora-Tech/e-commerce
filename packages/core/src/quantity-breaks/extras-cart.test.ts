/** SOURCE OF TRUTH: Quantity breaks gifts, add-ons and A/B pricing in a real cart (database) — WHAT: the gift is a ₹0 order line only at its tier and in stock, the add-on is priced by the server and never counts, a removed gift stays away, version B pays B's price / WHY: owner answers 23 Dec 2026; these lines are money and stock */
import {
  cart,
  cartLine,
  createDb,
  discount,
  inventoryLevel,
  order,
  orderLine,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { asc, eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createBuyNowCart } from '../cart/buy-now'
import { getCart, setLineQuantity } from '../cart/cart'
import { createProduct } from '../catalog/products'
import type { StoreContext } from '../context'
import { resolveCartDiscount } from '../discounts/resolve'
import { placeOrder } from '../order/place-order'
import { FakePaymentProvider } from '../providers/payment'
import { dealTestResults, endDealTest, recordDealVisit, startDealTest } from './ab-service'
import { dealArm } from './ab-test'
import { addTierToCart, tierLines } from './cart'
import { addDealExtras } from './extras-cart'
import { type DealInput, DealInputSchema } from './schemas'
import { getDeal, saveDeal } from './service'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const PAD = 249_900
const SKATES = 49_900
const REST = 54_900

const inStore = <T>(storeId: string, fn: (ctx: StoreContext) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx }))

async function seed() {
  const [s] = await owner
    .insert(store)
    .values({
      slug: 'waimers',
      name: 'Waimers',
      apps: { installed: ['quantity-breaks'] },
      address: { line1: 'Plot 1', city: 'Gurugram', state: 'HR', pincode: '122001' },
      gstRatePercent: 18,
    })
    .returning()
  const storeId = s?.id as string
  const product = (title: string, price: number, colours: string[]) =>
    inStore(storeId, ({ tx }) =>
      createProduct(tx, storeId, {
        title,
        status: 'active',
        options: colours.length
          ? [{ name: 'Colour', values: colours.map((value) => ({ value })) }]
          : [],
        variants: colours.length
          ? colours.map((c) => ({ optionValues: [c], pricePaise: price }))
          : [{ optionValues: [], pricePaise: price }],
      }),
    )
  const padId = await product('Pad', PAD, [])
  const skatesId = await product('Skates', SKATES, ['Black', 'White'])
  const restId = await product('Rest', REST, [])
  const variantsOf = (productId: string) =>
    owner
      .select()
      .from(variant)
      .where(eq(variant.productId, productId))
      .orderBy(asc(variant.position))
  const [pad] = await variantsOf(padId)
  const [black, white] = await variantsOf(skatesId)
  const [rest] = await variantsOf(restId)
  for (const [v, onHand] of [
    [pad, 20],
    [black, 5],
    [white, 0],
    [rest, 5],
  ] as const) {
    await owner
      .insert(inventoryLevel)
      .values({ storeId, variantId: v?.id as string, onHand })
      .onConflictDoNothing()
    await owner
      .update(inventoryLevel)
      .set({ onHand })
      .where(eq(inventoryLevel.variantId, v?.id as string))
  }
  const [c] = await owner.insert(cart).values({ storeId, visitorId: 'visitor-0' }).returning()
  return {
    storeId,
    cartId: c?.id as string,
    padId,
    skatesId,
    restId,
    pad: pad?.id as string,
    black: black?.id as string,
    white: white?.id as string,
    rest: rest?.id as string,
  }
}

type Seed = Awaited<ReturnType<typeof seed>>

const dealFor = (s: Seed, over: Partial<DealInput> = {}): DealInput =>
  DealInputSchema.parse({
    name: 'QB extras',
    title: 'Bundle & save',
    appliesTo: 'products',
    appliesToIds: [s.padId],
    tiers: [
      { quantity: 1, method: 'percent', value: 0 },
      { quantity: 2, method: 'percent', value: 1_000 },
      { quantity: 3, method: 'percent', value: 1_500 },
    ],
    defaultQuantity: 2,
    gift: {
      enabled: true,
      tiers: [{ quantity: 3, productId: s.skatesId, count: 1 }],
      showLocked: true,
      line: '',
      tag: 'FREE GIFT',
    },
    addon: {
      enabled: true,
      items: [{ productId: s.restId, method: 'price', value: 29_900 }],
      fromQuantity: null,
      title: 'Add a wrist rest',
      line: '',
      tag: '',
    },
    ...over,
  })

/** Add `n` pads as the deal's tier, with the gift and add-on the page sent. */
async function addTier(s: Seed, dealId: string, n: number, gift: string | null, addons: string[]) {
  await inStore(s.storeId, async (ctx) => {
    const lines = await tierLines(ctx, {
      dealId,
      productId: s.padId,
      lines: [{ variantId: s.pad, quantity: n }],
    })
    await addTierToCart(ctx, s.cartId, lines)
    await addDealExtras(ctx, s.cartId, { dealId, giftVariantId: gift, addonVariantIds: addons })
  })
}

const linesOf = async (s: Seed) =>
  (await inStore(s.storeId, (ctx) => getCart(ctx, s.cartId)))?.lines ?? []

describe('gift and add-on lines', () => {
  it('order: the gift is a ₹0 line with its stock reserved, the add-on at its server price', async () => {
    const s = await seed()
    const { id } = await inStore(s.storeId, (ctx) => saveDeal(ctx, dealFor(s)))
    await addTier(s, id, 3, s.black, [s.rest])
    // A tampered price on the lines is put right on the next read.
    await owner.update(cartLine).set({ unitPricePaise: 1 }).where(eq(cartLine.variantId, s.rest))
    const lines = await linesOf(s)
    expect(lines.find((l) => l.variantId === s.black)).toMatchObject({
      unitPricePaise: 0,
      quantity: 1,
      dealExtra: { dealId: id, kind: 'gift' },
      listPricePaise: SKATES,
    })
    expect(lines.find((l) => l.variantId === s.rest)?.unitPricePaise).toBe(29_900)
    // The discount is the pads' 15% only: the gift and the add-on take no more off.
    const d = await inStore(s.storeId, (ctx) => resolveCartDiscount(ctx, s.cartId, null))
    expect(d.outcome?.amountPaise).toBe(112_500)

    const placed = await inStore(s.storeId, (ctx) =>
      placeOrder(ctx, {
        cartId: s.cartId,
        paymentProvider: new FakePaymentProvider(),
        checkout: {
          name: 'QB',
          email: 'qb@example.com',
          phone: '9999999999',
          address: { line1: '1 Sector 5', city: 'Gurugram', stateCode: 'HR', pincode: '122001' },
        },
      }),
    )
    const ol = await owner.select().from(orderLine).where(eq(orderLine.orderId, placed.orderId))
    expect(ol.find((l) => l.variantId === s.black)).toMatchObject({
      unitPricePaise: 0,
      dealExtra: { dealId: id, kind: 'gift' },
    })
    const [o] = await owner.select().from(order).where(eq(order.id, placed.orderId))
    expect(o?.subtotalPaise).toBe(3 * PAD + 29_900)
    const [inv] = await owner
      .select()
      .from(inventoryLevel)
      .where(eq(inventoryLevel.variantId, s.black))
    expect(inv?.onHand).toBe(5)
  })

  it('re-prices an add-on even when no gift was picked (the extras count was always 0)', async () => {
    const s = await seed()
    const { id } = await inStore(s.storeId, (ctx) => saveDeal(ctx, dealFor(s)))
    await addTier(s, id, 2, null, [s.rest])
    await owner.update(cartLine).set({ unitPricePaise: REST }).where(eq(cartLine.variantId, s.rest))
    expect((await linesOf(s)).find((l) => l.variantId === s.rest)?.unitPricePaise).toBe(29_900)
  })

  it('below the tier the gift leaves; back at it the gift returns; removed it stays away', async () => {
    const s = await seed()
    const { id } = await inStore(s.storeId, (ctx) => saveDeal(ctx, dealFor(s)))
    await addTier(s, id, 3, s.black, [])
    const padLine = (await linesOf(s)).find((l) => l.variantId === s.pad)
    if (!padLine) throw new Error('no pad line')
    await inStore(s.storeId, (ctx) => setLineQuantity(ctx, s.cartId, padLine.id, 2))
    expect((await linesOf(s)).some((l) => l.dealExtra)).toBe(false)
    await inStore(s.storeId, (ctx) => setLineQuantity(ctx, s.cartId, padLine.id, 3))
    const back = (await linesOf(s)).find((l) => l.dealExtra)
    expect(back).toMatchObject({ variantId: s.black, unitPricePaise: 0 })
    // The shopper may remove it, and may not change its quantity.
    await inStore(s.storeId, (ctx) => setLineQuantity(ctx, s.cartId, back?.id as string, 4))
    expect((await linesOf(s)).find((l) => l.dealExtra)?.quantity).toBe(1)
    await inStore(s.storeId, (ctx) => setLineQuantity(ctx, s.cartId, back?.id as string, 0))
    await inStore(s.storeId, (ctx) => setLineQuantity(ctx, s.cartId, padLine.id, 4))
    expect((await linesOf(s)).some((l) => l.dealExtra)).toBe(false)
  })

  it('an out of stock gift is never given, and the tier still goes in at its price', async () => {
    const s = await seed()
    const { id } = await inStore(s.storeId, (ctx) => saveDeal(ctx, dealFor(s)))
    await addTier(s, id, 3, s.white, [])
    const lines = await linesOf(s)
    expect(lines.some((l) => l.dealExtra)).toBe(false)
    expect(lines.find((l) => l.variantId === s.pad)?.quantity).toBe(3)
    // A repeat add changes nothing.
    await addTier(s, id, 0 + 3, s.black, [])
    await addTier(s, id, 3, s.black, [])
    expect((await linesOf(s)).filter((l) => l.dealExtra?.kind === 'gift')).toHaveLength(1)
  })

  it('a phase 1 deal (no gift, no add-on) adds no extra line', async () => {
    const s = await seed()
    const { id } = await inStore(s.storeId, (ctx) =>
      saveDeal(ctx, dealFor(s, { gift: null, addon: null })),
    )
    await addTier(s, id, 3, s.black, [s.rest])
    expect((await linesOf(s)).map((l) => l.variantId)).toEqual([s.pad])
  })
})

describe('A/B test pricing', () => {
  it('version B "no deal" charges B visitors the full price; keeping A ends it', async () => {
    const s = await seed()
    const { id } = await inStore(s.storeId, (ctx) =>
      saveDeal(ctx, dealFor(s, { gift: null, addon: null })),
    )
    await inStore(s.storeId, (ctx) =>
      startDealTest(ctx, id, { b: { kind: 'none' }, metric: 'revenue' }),
    )
    const test = (await inStore(s.storeId, (ctx) => getDeal(ctx, id))).abTest
    // A visitor id in each version.
    const inB = Array.from({ length: 50 }, (_, i) => `v-${i}`).find((v) => dealArm(test, v) === 'b')
    const inA = Array.from({ length: 50 }, (_, i) => `v-${i}`).find((v) => dealArm(test, v) === 'a')
    await addTier(s, id, 2, null, [])
    const off = async (visitorId: string) => {
      await owner.update(cart).set({ visitorId }).where(eq(cart.id, s.cartId))
      return (await inStore(s.storeId, (ctx) => resolveCartDiscount(ctx, s.cartId, null))).outcome
        ?.amountPaise
    }
    expect(await off(inA as string)).toBe(50_000)
    expect(await off(inB as string)).toBeUndefined()
    await inStore(s.storeId, (ctx) => endDealTest(ctx, id, 'a'))
    expect(await off(inB as string)).toBe(50_000)
  })

  it("results count each version's visitors and the orders they placed after their visit", async () => {
    const s = await seed()
    const { id } = await inStore(s.storeId, (ctx) =>
      saveDeal(ctx, dealFor(s, { gift: null, addon: null })),
    )
    await inStore(s.storeId, (ctx) =>
      startDealTest(ctx, id, { b: { kind: 'none' }, metric: 'revenue' }),
    )
    const test = (await inStore(s.storeId, (ctx) => getDeal(ctx, id))).abTest
    if (!test) throw new Error('no test')
    const ids = Array.from({ length: 60 }, (_, i) => `r-${i}`)
    const inA = ids.filter((v) => dealArm(test, v) === 'a').slice(0, 3)
    const inB = ids.filter((v) => dealArm(test, v) === 'b').slice(0, 2)
    await inStore(s.storeId, async (ctx) => {
      const visit = (visitorId: string) =>
        recordDealVisit(ctx.tx, ctx.storeId, {
          dealId: id,
          testId: test.id,
          visitorId,
          arm: dealArm(test, visitorId) ?? 'a',
        })
      for (const v of [...inA, ...inB]) await visit(v)
      // A second view is not a second visitor.
      await visit(inA[0] as string)
    })
    await owner
      .update(cart)
      .set({ visitorId: inA[0] as string })
      .where(eq(cart.id, s.cartId))
    await addTier(s, id, 2, null, [])
    const placed = await inStore(s.storeId, (ctx) =>
      placeOrder(ctx, {
        cartId: s.cartId,
        paymentProvider: new FakePaymentProvider(),
        checkout: {
          name: 'QB',
          email: 'qb@example.com',
          phone: '9999999999',
          address: { line1: '1 Sector 5', city: 'Gurugram', stateCode: 'HR', pincode: '122001' },
        },
      }),
    )
    // An unpaid draft is not revenue; once paid it is open and counts.
    const unpaid = await inStore(s.storeId, (ctx) => dealTestResults(ctx, id))
    expect(unpaid?.a.orders).toBe(0)
    await owner.update(order).set({ status: 'open' }).where(eq(order.id, placed.orderId))
    const [o] = await owner.select().from(order).where(eq(order.id, placed.orderId))
    const r = await inStore(s.storeId, (ctx) => dealTestResults(ctx, id))
    expect(r?.a).toMatchObject({ visitors: 3, orders: 1, revenuePaise: o?.totalPaise })
    expect(r?.b).toMatchObject({ visitors: 2, orders: 0, revenuePaise: 0 })
    expect(r?.verdict.kind).toBe('not_enough')
    // The chart starts on the test's first day; the order reached the 2-pad tier.
    expect(r?.detail.days.at(-1)?.a).toBe(Math.round((o?.totalPaise ?? 0) / 3))
    expect(r?.detail.tiers).toEqual([{ quantity: 2, a: 1, b: 0 }])
    expect(r?.detail.addon).toEqual({ a: 0, b: 0 })
  })
})

describe("a code that takes the deal's place", () => {
  it('takes the gift and the add-on price too, in the cart and in the order', async () => {
    const s = await seed()
    const { id } = await inStore(s.storeId, (ctx) => saveDeal(ctx, dealFor(s)))
    await addTier(s, id, 3, s.black, [s.rest])
    await owner.insert(discount).values({
      storeId: s.storeId,
      title: 'BIG',
      kind: 'code',
      code: 'BIG',
      method: 'percent',
      value: 5000,
      appliesTo: 'all',
    })
    // The code is bigger than the deal and does not add up with it: the deal is off this cart.
    await owner.update(cart).set({ discountCode: 'BIG' }).where(eq(cart.id, s.cartId))
    let lines = await linesOf(s)
    expect(lines.find((l) => l.variantId === s.black)).toBeUndefined()
    expect(lines.find((l) => l.variantId === s.rest)?.unitPricePaise).toBe(REST)
    // Code gone: the gift is back in the picked colour and the add-on at its deal price.
    await owner.update(cart).set({ discountCode: null }).where(eq(cart.id, s.cartId))
    lines = await linesOf(s)
    expect(lines.find((l) => l.variantId === s.black)?.unitPricePaise).toBe(0)
    expect(lines.find((l) => l.variantId === s.rest)?.unitPricePaise).toBe(29_900)

    // Typed at checkout only (not saved on the cart): placeOrder settles the lines the same way.
    const placed = await inStore(s.storeId, (ctx) =>
      placeOrder(ctx, {
        cartId: s.cartId,
        discountCode: 'BIG',
        paymentProvider: new FakePaymentProvider(),
        checkout: {
          name: 'QB',
          email: 'qb@example.com',
          phone: '9999999999',
          address: { line1: '1 Sector 5', city: 'Gurugram', stateCode: 'HR', pincode: '122001' },
        },
      }),
    )
    const ol = await owner.select().from(orderLine).where(eq(orderLine.orderId, placed.orderId))
    expect(ol.find((l) => l.variantId === s.black)).toBeUndefined()
    expect(ol.find((l) => l.variantId === s.rest)?.unitPricePaise).toBe(REST)
    const [o] = await owner.select().from(order).where(eq(order.id, placed.orderId))
    expect(o?.subtotalPaise).toBe(3 * PAD + REST)
  })
})

describe('Buy it now', () => {
  it('carries the picked gift and ticked add-on, priced by the server', async () => {
    const s = await seed()
    const { id } = await inStore(s.storeId, (ctx) => saveDeal(ctx, dealFor(s)))
    const cartId = await inStore(s.storeId, async (ctx) => {
      const own = await createBuyNowCart(ctx, { variantId: s.pad, quantity: 3 })
      await addDealExtras(ctx, own, {
        dealId: id,
        giftVariantId: s.black,
        addonVariantIds: [s.rest],
      })
      return own
    })
    // A tampered add-on price is put right before the order reads it.
    await owner.update(cartLine).set({ unitPricePaise: 1 }).where(eq(cartLine.variantId, s.rest))
    const placed = await inStore(s.storeId, (ctx) =>
      placeOrder(ctx, {
        cartId,
        paymentProvider: new FakePaymentProvider(),
        checkout: {
          name: 'QB',
          email: 'qb@example.com',
          phone: '9999999999',
          address: { line1: '1 Sector 5', city: 'Gurugram', stateCode: 'HR', pincode: '122001' },
        },
      }),
    )
    const ol = await owner.select().from(orderLine).where(eq(orderLine.orderId, placed.orderId))
    expect(ol.find((l) => l.variantId === s.black)).toMatchObject({
      unitPricePaise: 0,
      quantity: 1,
      dealExtra: { dealId: id, kind: 'gift' },
    })
    expect(ol.find((l) => l.variantId === s.rest)?.unitPricePaise).toBe(29_900)
  })
})
