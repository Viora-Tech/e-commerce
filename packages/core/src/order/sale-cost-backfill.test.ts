/** SOURCE OF TRUTH: sale cost backfill tests — WHAT: lines sold with no cost take the variant's first cost / WHY: #2532 showed 97% margin */
import {
  cart,
  cartLine,
  createDb,
  inventoryLevel,
  orderLine,
  product,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { bulkEdit } from '../catalog/bulk-edit'
import { FakePaymentProvider } from '../providers/payment'
import { placeOrderAndPay } from './place-order'
import { backfillMissingSaleCosts, fillMissingSaleCost } from './sale-cost-backfill'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

/** A store with two ₹1,180 variants, neither with a cost yet. */
async function seed(slug: string) {
  const [s] = await owner
    .insert(store)
    .values({ slug, name: slug, payments: { enabled: ['razorpay'] } })
    .returning()
  const storeId = s?.id as string
  const [p] = await owner
    .insert(product)
    .values({ storeId, handle: 'mouse', title: 'Mouse', status: 'active' })
    .returning()
  const variants = await owner
    .insert(variant)
    .values(
      ['White', 'Black'].map((title) => ({
        storeId,
        productId: p?.id as string,
        title,
        pricePaise: 118_000,
        weightGrams: 100,
      })),
    )
    .returning()
  for (const v of variants)
    await owner.insert(inventoryLevel).values({ storeId, variantId: v.id, onHand: 10 })
  return { storeId, white: variants[0]?.id as string, black: variants[1]?.id as string }
}

async function place(storeId: string, variantId: string) {
  const [c] = await owner.insert(cart).values({ storeId }).returning()
  await owner.insert(cartLine).values({
    storeId,
    cartId: c?.id as string,
    variantId,
    quantity: 1,
    unitPricePaise: 118_000,
  })
  const placed = await placeOrderAndPay(app, storeId, {
    cartId: c?.id as string,
    paymentProvider: new FakePaymentProvider({ mode: 'capture', id: 'razorpay' }),
    orderAgain: true,
    checkout: {
      email: 'a@example.com',
      phone: '9820012345',
      name: 'Aarav',
      address: { line1: '1 Road', city: 'Gurugram', stateCode: 'HR', pincode: '122001' },
    },
  })
  const [line] = await owner.select().from(orderLine).where(eq(orderLine.orderId, placed.orderId))
  return line?.id as string
}

const lineOf = async (id: string) =>
  (await owner.select().from(orderLine).where(eq(orderLine.id, id)))[0]

const setCost = (variantId: string, costPaise: number) =>
  owner.update(variant).set({ costPaise }).where(eq(variant.id, variantId))

describe('fillMissingSaleCost', () => {
  it('fills lines sold with no cost, leaves costed lines, other variants and other stores alone', async () => {
    const a = await seed('waimers')
    const b = await seed('other')
    const missing = await place(a.storeId, a.white)
    const otherVariant = await place(a.storeId, a.black)
    const otherStore = await place(b.storeId, b.white)
    await setCost(a.white, 40_000)
    const costed = await place(a.storeId, a.white)
    // The cost moves on; the line that sold at ₹400 keeps it.
    await setCost(a.white, 45_000)
    await setCost(b.white, 99_000)

    const filled = await withStore(app, a.storeId, (tx) =>
      fillMissingSaleCost(tx, a.storeId, [a.white, b.white]),
    )

    expect(filled).toBe(1)
    expect(await lineOf(missing)).toMatchObject({ costAtSalePaise: 45_000, costEstimated: true })
    expect(await lineOf(costed)).toMatchObject({ costAtSalePaise: 40_000, costEstimated: false })
    expect(await lineOf(otherVariant)).toMatchObject({ costAtSalePaise: null })
    expect(await lineOf(otherStore)).toMatchObject({ costAtSalePaise: null })
  })

  it('does nothing while the variant still has no cost', async () => {
    const a = await seed('waimers')
    const missing = await place(a.storeId, a.white)
    const filled = await withStore(app, a.storeId, (tx) =>
      fillMissingSaleCost(tx, a.storeId, [a.white]),
    )
    expect(filled).toBe(0)
    expect(await lineOf(missing)).toMatchObject({ costAtSalePaise: null, costEstimated: false })
  })

  it('a bulk edit that gives a variant its cost fills the orders sold without one', async () => {
    const a = await seed('waimers')
    const missing = await place(a.storeId, a.white)
    await withStore(app, a.storeId, (tx) =>
      bulkEdit(tx, a.storeId, [{ variantId: a.white, variant: { costPaise: 52_000 } }]),
    )
    expect(await lineOf(missing)).toMatchObject({ costAtSalePaise: 52_000, costEstimated: true })
  })
})

describe('backfillMissingSaleCosts', () => {
  it('fills every variant of this store only, and a second run finds nothing', async () => {
    const a = await seed('waimers')
    const b = await seed('other')
    const white = await place(a.storeId, a.white)
    const black = await place(a.storeId, a.black)
    const otherStore = await place(b.storeId, b.white)
    await setCost(a.white, 40_000)
    await setCost(a.black, 30_000)
    await setCost(b.white, 99_000)

    const run = () => withStore(app, a.storeId, (tx) => backfillMissingSaleCosts(tx, a.storeId))
    expect(await run()).toBe(2)
    expect(await run()).toBe(0)
    expect(await lineOf(white)).toMatchObject({ costAtSalePaise: 40_000, costEstimated: true })
    expect(await lineOf(black)).toMatchObject({ costAtSalePaise: 30_000, costEstimated: true })
    expect(await lineOf(otherStore)).toMatchObject({ costAtSalePaise: null })
  })
})
