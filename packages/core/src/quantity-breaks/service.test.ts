/** SOURCE OF TRUTH: tests for the Quantity breaks app end to end (database) — WHAT: a deal saved by the app prices the cart, checkout, the order's GST and a part return the same; one live deal per product; pause, copy, delete and uninstall; a market's currency; the app's numbers / WHY: the deal is real money, so the page, the cart and the order must never disagree */
import {
  cart,
  createDb,
  discount,
  discountUsage,
  inventoryLevel,
  order,
  orderLine,
  payment,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { tierAmount } from '@commerce/money'
import { asc, eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { getCart, setLineQuantity } from '../cart/cart'
import { createProduct } from '../catalog/products'
import { createCollection } from '../collections/service'
import type { StoreContext } from '../context'
import { resolveCartDiscount } from '../discounts/resolve'
import { createMarket } from '../markets/service'
import { placeOrder } from '../order/place-order'
import { FakePaymentProvider } from '../providers/payment'
import { refundReturn, suggestedRefundPaise } from '../returns/resolve'
import { approveReturn, receiveReturn, requestReturn } from '../returns/service'
import { addTierToCart, DealChanged, TierOutOfStock, tierLines } from './cart'
import { DealOverlap } from './overlap'
import { dealNow, productDeals } from './product-deal'
import { type DealInput, DealInputSchema } from './schemas'
import {
  deleteDeal,
  duplicateDeal,
  getDeal,
  listDeals,
  pauseAllDeals,
  saveDeal,
  setDealLive,
} from './service'
import { dealNumbers, quantityBreakStats } from './stats'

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

/** A shop in Haryana with the app: a pad in two colours, a mouse, and a "Pads" collection. */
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
  const ids = await inStore(storeId, async ({ tx }) => {
    const padId = await createProduct(tx, storeId, {
      title: 'Pad',
      status: 'active',
      options: [{ name: 'Colour', values: [{ value: 'Black' }, { value: 'White' }] }],
      variants: [
        { optionValues: ['Black'], pricePaise: PAD },
        { optionValues: ['White'], pricePaise: PAD },
      ],
    })
    const mouseId = await createProduct(tx, storeId, {
      title: 'Mouse',
      status: 'active',
      options: [],
      variants: [{ optionValues: [], pricePaise: 100_000 }],
    })
    const padsId = await createCollection(tx, storeId, {
      title: 'Pads',
      kind: 'manual',
      productIds: [padId],
    })
    return { padId, mouseId, padsId }
  })
  const variantsOf = (productId: string) =>
    owner
      .select()
      .from(variant)
      .where(eq(variant.productId, productId))
      .orderBy(asc(variant.position))
  const [black, white] = await variantsOf(ids.padId)
  const [mouse] = await variantsOf(ids.mouseId)
  for (const v of [black, white, mouse]) {
    await owner
      .insert(inventoryLevel)
      .values({ storeId, variantId: v?.id as string, onHand: 10 })
      .onConflictDoNothing()
  }
  await owner.update(inventoryLevel).set({ onHand: 10 })
  const [c] = await owner.insert(cart).values({ storeId }).returning()
  return {
    storeId,
    cartId: c?.id as string,
    ...ids,
    black: black?.id as string,
    white: white?.id as string,
    mouse: mouse?.id as string,
  }
}

const inStore = <T>(storeId: string, fn: (ctx: StoreContext) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx }))

const dealFor = (productIds: string[], over: Partial<DealInput> = {}): DealInput =>
  DealInputSchema.parse({
    name: 'QB test pads',
    title: 'Bundle & save',
    appliesTo: 'products',
    appliesToIds: productIds,
    tiers: [
      { quantity: 1, method: 'percent', value: 0 },
      { quantity: 2, method: 'percent', value: 1_000, badge: 'Most popular' },
      { quantity: 3, method: 'percent', value: 1_500 },
    ],
    defaultQuantity: 2,
    ...over,
  })

const address = { line1: '1 Sector 5', city: 'Gurugram', stateCode: 'HR', pincode: '122001' }

const place = (ctx: StoreContext, cartId: string, discountCode?: string) =>
  placeOrder(ctx, {
    cartId,
    ...(discountCode ? { discountCode } : {}),
    paymentProvider: new FakePaymentProvider(),
    checkout: { name: 'QB test', email: 'qb@example.com', phone: '9999999999', address },
  })

describe('one price for a tier', () => {
  it('the page, the cart, the order, its GST and a part return agree', async () => {
    const s = await seed()
    const { id } = await inStore(s.storeId, (ctx) => saveDeal(ctx, dealFor([s.padId])))
    const deal = await inStore(s.storeId, async (ctx) => dealNow(await productDeals(ctx, s.padId)))
    const tier = deal?.tiers[1]
    if (!tier) throw new Error('no deal')
    const onPage = tierAmount(
      [1, 2].map(() => ({ productId: s.padId, quantity: 1, unitPricePaise: PAD })),
      tier,
    )
    // 10% of Rs. 4,998 in whole rupees.
    expect(onPage).toBe(50_000)

    const lines = [
      { variantId: s.black, quantity: 1 },
      { variantId: s.white, quantity: 1 },
    ]
    const discounted = await inStore(s.storeId, async (ctx) => {
      const ok = await tierLines(ctx, { dealId: id, productId: s.padId, lines })
      await addTierToCart(ctx, s.cartId, ok)
      return resolveCartDiscount(ctx, s.cartId, null)
    })
    expect(discounted.outcome?.amountPaise).toBe(onPage)
    // One more pad moves all three to 15%: Rs. 7,497 less Rs. 1,125.
    expect(discounted.nudges).toMatchObject([{ needed: 1, amountPaise: 112_500 }])

    const placed = await inStore(s.storeId, (ctx) => place(ctx, s.cartId))
    const [o] = await owner.select().from(order).where(eq(order.id, placed.orderId))
    expect(o).toMatchObject({ discountPaise: 50_000, discountLabel: 'Bundle & save' })
    expect(o?.totalPaise).toBe(2 * PAD - 50_000 + (o?.shippingPaise ?? 0))
    // The tax is inside what was paid, halved between centre and state.
    const gst = o?.taxBreakdown as { taxPaise: number; cgstPaise: number; sgstPaise: number }
    expect(gst.taxPaise).toBe(Math.round(((o?.totalPaise ?? 0) * 18) / 118))
    expect(gst.cgstPaise + gst.sgstPaise).toBe(gst.taxPaise)
    const [use] = await owner.select().from(discountUsage)
    expect(use).toMatchObject({
      amountPaise: 50_000,
      tiers: [{ tierQuantity: 2, items: 2, grossPaise: 2 * PAD, amountPaise: 50_000 }],
    })

    // Delivered and paid: returning one of the two pays back its half.
    await owner.update(order).set({ status: 'open', deliveredAt: new Date() })
    await owner.update(orderLine).set({ fulfilledQuantity: 1 })
    await owner.delete(payment)
    await owner.insert(payment).values({
      storeId: s.storeId,
      orderId: placed.orderId,
      provider: 'manual',
      providerRef: 'qb',
      status: 'captured',
      amountPaise: o?.totalPaise ?? 0,
    })
    const [line] = await owner.select().from(orderLine)
    const back = await inStore(s.storeId, async (ctx) => {
      const r = await requestReturn(ctx, {
        orderId: placed.orderId,
        lines: [{ orderLineId: line?.id as string, quantity: 1 }],
        reason: 'damaged',
        requestedBy: 'merchant',
      })
      await approveReturn(ctx, r.id)
      await receiveReturn(ctx, r.id, { condition: 'good' })
      const amountPaise = await suggestedRefundPaise(ctx, r.id)
      await refundReturn(ctx, r.id, {
        amountPaise,
        method: 'upi',
        providerFor: async () => null,
      })
      return amountPaise
    })
    expect(back).toBe(PAD - 25_000)
    const [after] = await owner.select().from(order).where(eq(order.id, placed.orderId))
    expect(after?.paymentStatus).toBe('partially_refunded')
  })

  it('follows the quantity in the cart', async () => {
    const s = await seed()
    await inStore(s.storeId, (ctx) => saveDeal(ctx, dealFor([s.padId])))
    const worth = (quantity: number) =>
      inStore(s.storeId, async (ctx) => {
        const line = (await getCart(ctx, s.cartId))?.lines[0]
        if (line) await setLineQuantity(ctx, s.cartId, line.id, quantity)
        else await addTierToCart(ctx, s.cartId, [{ variantId: s.black, quantity }])
        return (await resolveCartDiscount(ctx, s.cartId, null)).outcome?.amountPaise ?? 0
      })
    expect(await worth(1)).toBe(0)
    expect(await worth(2)).toBe(50_000)
    expect(await worth(3)).toBe(112_500)
    // Volume pricing: five at the tier for 3.
    expect(await worth(5)).toBe(187_400)
    expect(await worth(1)).toBe(0)
  })

  it('works with an order code, and a product code replaces it', async () => {
    const s = await seed()
    await inStore(s.storeId, (ctx) => saveDeal(ctx, dealFor([s.padId])))
    await owner.insert(discount).values([
      {
        storeId: s.storeId,
        title: 'ORDER100',
        kind: 'code',
        code: 'ORDER100',
        type: 'order',
        method: 'fixed',
        value: 10_000,
        combinesWith: { products: true, order: false, shipping: true },
      },
      {
        storeId: s.storeId,
        title: 'PAD5',
        kind: 'code',
        code: 'PAD5',
        type: 'products',
        method: 'percent',
        value: 500,
        appliesTo: 'products',
        appliesToIds: [s.padId],
      },
    ])
    await inStore(s.storeId, (ctx) =>
      addTierToCart(ctx, s.cartId, [{ variantId: s.black, quantity: 2 }]),
    )
    const withCode = (code: string) =>
      inStore(s.storeId, (ctx) => resolveCartDiscount(ctx, s.cartId, code))
    expect((await withCode('ORDER100')).outcome?.amountPaise).toBe(60_000)
    const product = await withCode('PAD5')
    expect(product.outcome?.amountPaise).toBeLessThan(50_000)
    // The deal is not applied, so nothing nudges the shopper towards its next tier.
    expect(product.nudges ?? []).toEqual([])
  })

  it('charges a market’s own currency for the discounted total', async () => {
    const s = await seed()
    const uk = await inStore(s.storeId, async (ctx) => {
      await saveDeal(ctx, dealFor([s.padId]))
      return createMarket(ctx, {
        name: 'United Kingdom',
        countries: ['GB'],
        currency: 'gbp',
        manualRate: '0.01',
      })
    })
    await owner.update(cart).set({ marketId: uk.id })
    const placed = await inStore(s.storeId, async (ctx) => {
      await addTierToCart(ctx, s.cartId, [{ variantId: s.black, quantity: 2 }], { marketId: uk.id })
      return placeOrder(ctx, {
        cartId: s.cartId,
        paymentProvider: new FakePaymentProvider(),
        checkout: {
          name: 'QB test',
          email: 'qb@example.com',
          phone: '+447911123456',
          address: {
            line1: '10 Downing St',
            city: 'London',
            stateCode: '',
            pincode: 'SW1A 2AA',
            countryCode: 'GB',
          },
        },
      })
    })
    const [o] = await owner.select().from(order).where(eq(order.id, placed.orderId))
    expect(o?.discountPaise).toBe(50_000)
    expect(o?.presentmentCurrency).toBe('GBP')
    const off = Number(o?.presentmentSubtotalMinor) - Number(o?.presentmentDiscountMinor)
    expect(Number(o?.presentmentDiscountMinor)).toBeGreaterThan(0)
    expect(Number(o?.presentmentTotalMinor)).toBeGreaterThanOrEqual(off)
  })
})

describe('what the page may add', () => {
  it('refuses a tier the deal does not have, another product and an ended deal', async () => {
    const s = await seed()
    const { id } = await inStore(s.storeId, (ctx) => saveDeal(ctx, dealFor([s.padId])))
    const ask = (lines: { variantId: string; quantity: number }[]) =>
      inStore(s.storeId, (ctx) => tierLines(ctx, { dealId: id, productId: s.padId, lines }))
    await expect(ask([{ variantId: s.black, quantity: 4 }])).rejects.toBeInstanceOf(DealChanged)
    await expect(ask([{ variantId: s.mouse, quantity: 2 }])).rejects.toBeInstanceOf(DealChanged)
    await inStore(s.storeId, (ctx) => setDealLive(ctx, id, false))
    await expect(ask([{ variantId: s.black, quantity: 2 }])).rejects.toBeInstanceOf(DealChanged)
  })

  it('adds all of a tier or nothing', async () => {
    const s = await seed()
    await owner
      .update(inventoryLevel)
      .set({ onHand: 1 })
      .where(eq(inventoryLevel.variantId, s.white))
    await expect(
      inStore(s.storeId, (ctx) =>
        addTierToCart(ctx, s.cartId, [
          { variantId: s.black, quantity: 1 },
          { variantId: s.white, quantity: 2 },
        ]),
      ),
    ).rejects.toBeInstanceOf(TierOutOfStock)
    const left = await inStore(s.storeId, (ctx) => getCart(ctx, s.cartId))
    expect(left?.lines).toEqual([])
  })

  it('shows a deal only between its dates, and none without the app', async () => {
    const s = await seed()
    const startsAt = new Date(Date.now() + 86_400_000)
    await inStore(s.storeId, (ctx) => saveDeal(ctx, dealFor([s.padId], { startsAt })))
    const deals = await inStore(s.storeId, (ctx) => productDeals(ctx, s.padId))
    expect(dealNow(deals)).toBeNull()
    expect(dealNow(deals, new Date(startsAt.getTime() + 1))?.title).toBe('Bundle & save')
    await owner.update(store).set({ apps: { installed: [] } })
    expect(await inStore(s.storeId, (ctx) => productDeals(ctx, s.padId))).toEqual([])
  })
})

describe('one live deal per product', () => {
  it('names the other deal, across products, collections and the whole shop', async () => {
    const s = await seed()
    await inStore(s.storeId, (ctx) => saveDeal(ctx, dealFor([s.padId])))
    const save = (over: Partial<DealInput>) =>
      inStore(s.storeId, (ctx) => saveDeal(ctx, dealFor([s.padId], { name: 'Other', ...over })))
    await expect(save({})).rejects.toThrow('"QB test pads" is already live on 1 product')
    await expect(save({ appliesTo: 'collections', appliesToIds: [s.padsId] })).rejects.toThrow(
      DealOverlap,
    )
    await expect(save({ appliesTo: 'all', appliesToIds: [] })).rejects.toThrow(DealOverlap)
    // Another product, and a paused deal on the same one, are fine.
    await expect(save({ appliesToIds: [s.mouseId] })).resolves.toBeTruthy()
    const paused = await save({ status: 'disabled' })
    await expect(inStore(s.storeId, (ctx) => setDealLive(ctx, paused.id, true))).rejects.toThrow(
      DealOverlap,
    )
  })

  it('lets two deals run one after the other', async () => {
    const s = await seed()
    const turn = new Date(Date.now() + 86_400_000)
    await inStore(s.storeId, (ctx) => saveDeal(ctx, dealFor([s.padId], { endsAt: turn })))
    await expect(
      inStore(s.storeId, (ctx) => saveDeal(ctx, dealFor([s.padId], { startsAt: turn }))),
    ).resolves.toBeTruthy()
  })
})

describe('the deals list', () => {
  it('copies a deal paused, keeps a used discount and stops all with the app', async () => {
    const s = await seed()
    const { id } = await inStore(s.storeId, (ctx) => saveDeal(ctx, dealFor([s.padId])))
    const copy = await inStore(s.storeId, (ctx) => duplicateDeal(ctx, id))
    const copied = await inStore(s.storeId, (ctx) => getDeal(ctx, copy.id))
    expect(copied).toMatchObject({ name: 'QB test pads (copy)', state: 'paused' })
    expect(copied.targets).toEqual([{ id: s.padId, title: 'Pad' }])

    await inStore(s.storeId, async (ctx) => {
      await addTierToCart(ctx, s.cartId, [{ variantId: s.black, quantity: 3 }])
      await place(ctx, s.cartId)
    })
    await owner.update(order).set({ status: 'open' })
    await owner.update(discountUsage).set({ counted: true })
    const numbers = await inStore(s.storeId, (ctx) => dealNumbers(ctx, id))
    // Rs. 7,497 less Rs. 1,125 for three: two thirds of it came from the extra two.
    expect(numbers).toEqual({ orders: 1, addedPaise: 424_800, savedPaise: 112_500 })
    const stats = await inStore(s.storeId, (ctx) => quantityBreakStats(ctx))
    expect(stats.current).toMatchObject({ orders: 1, tierOrders: 1, takeRate: 1 })
    expect(stats.previous).toMatchObject({ orders: 0, tierOrders: 0, takeRate: null })

    await inStore(s.storeId, (ctx) => deleteDeal(ctx, id))
    await inStore(s.storeId, (ctx) => deleteDeal(ctx, copy.id))
    expect(await inStore(s.storeId, listDeals)).toEqual([])
    expect(await owner.select({ status: discount.status }).from(discount)).toEqual([
      { status: 'disabled' },
    ])

    await inStore(s.storeId, (ctx) => saveDeal(ctx, dealFor([s.padId])))
    await inStore(s.storeId, pauseAllDeals)
    expect((await inStore(s.storeId, listDeals)).map((d) => d.state)).toEqual(['paused'])
  })
})
