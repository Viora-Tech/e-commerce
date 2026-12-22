/** SOURCE OF TRUTH: the shop's request rules on real requests — one request per order, refund not allowed by a collection rule, the unboxing video, "review every request", and the refund fee on the suggested refund */
import {
  collection,
  collectionProduct,
  createDb,
  customer,
  order,
  orderLine,
  payment,
  product,
  store,
  variant,
  warrantyRule,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { StoreContext } from '../context'
import { defaultReturnPolicy, type ReturnPolicy } from './policy'
import { ReturnRuleRefused } from './request-rules'
import { suggestedRefund } from './resolve'
import { approveReturn, receiveReturn, requestReturn } from './service'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const inStore = <T>(storeId: string, fn: (ctx: StoreContext) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx }))

/** A delivered order of a ₹1,000 keyboard and a ₹500 mouse, paid online or by COD. */
async function seed(policy: Partial<ReturnPolicy>, paymentMethod = 'manual') {
  const [s] = await owner
    .insert(store)
    .values({
      slug: `r-${Math.random().toString(36).slice(2)}`,
      name: 'Waimers',
      returns: { ...defaultReturnPolicy, ...policy },
    })
    .returning()
  if (!s) throw new Error('seed')
  const [cu] = await owner
    .insert(customer)
    .values({ storeId: s.id, email: 'asha@example.com', name: 'Asha' })
    .returning()
  const products = await owner
    .insert(product)
    .values([
      { storeId: s.id, handle: 'kb', title: 'Keyboard', status: 'active' },
      { storeId: s.id, handle: 'mouse', title: 'Mouse', status: 'active' },
    ])
    .returning()
  const [kbP, mouseP] = products
  if (!kbP || !mouseP) throw new Error('seed')
  const variants = await owner
    .insert(variant)
    .values([
      { storeId: s.id, productId: kbP.id, title: 'Default', pricePaise: 100000 },
      { storeId: s.id, productId: mouseP.id, title: 'Default', pricePaise: 50000 },
    ])
    .returning()
  const [o] = await owner
    .insert(order)
    .values({
      storeId: s.id,
      number: 1,
      status: 'open',
      customerId: cu?.id,
      subtotalPaise: 150000,
      totalPaise: 150000,
      paymentMethod,
      email: 'asha@example.com',
      deliveredAt: new Date(),
    })
    .returning()
  if (!o) throw new Error('seed')
  const lines = await owner
    .insert(orderLine)
    .values(
      variants.map((v) => ({
        storeId: s.id,
        orderId: o.id,
        variantId: v.id,
        title: v.title,
        variantTitle: 'Default',
        quantity: 1,
        fulfilledQuantity: 1,
        unitPricePaise: v.pricePaise ?? 0,
      })),
    )
    .returning()
  await owner.insert(payment).values({
    storeId: s.id,
    orderId: o.id,
    provider: 'manual',
    providerRef: `ref_${o.id}`,
    status: 'captured',
    amountPaise: 150000,
  })
  return {
    storeId: s.id,
    orderId: o.id,
    customerId: cu?.id as string,
    mouseProductId: mouseP.id,
    kb: lines[0]?.id as string,
    mouse: lines[1]?.id as string,
  }
}

type Seed = Awaited<ReturnType<typeof seed>>

const ask = (
  s: Seed,
  lineId: string,
  more: { reason?: string; videoUrl?: string; by?: 'customer' | 'merchant' } = {},
) =>
  inStore(s.storeId, (ctx) =>
    requestReturn(ctx, {
      orderId: s.orderId,
      lines: [{ orderLineId: lineId, quantity: 1 }],
      reason: more.reason ?? 'quality',
      videoUrl: more.videoUrl,
      requestedBy: more.by ?? 'customer',
      customerId: s.customerId,
    }),
  )

const refusedWith = (code: string) => expect.objectContaining({ code })

describe('one request per order', () => {
  it("refuses a shopper's second request; staff can still open one", async () => {
    const s = await seed({ onePerOrder: true })
    await ask(s, s.kb)
    await expect(ask(s, s.mouse)).rejects.toEqual(refusedWith('RETURN_ONE_PER_ORDER'))
    await expect(ask(s, s.mouse)).rejects.toBeInstanceOf(ReturnRuleRefused)
    await expect(ask(s, s.mouse, { by: 'merchant' })).resolves.toMatchObject({
      status: 'requested',
    })
  })

  it('takes a second request while the rule is off', async () => {
    const s = await seed({})
    await ask(s, s.kb)
    await expect(ask(s, s.mouse)).resolves.toMatchObject({ status: 'requested' })
  })
})

describe('what customers can ask for', () => {
  it('a collection rule with no refund refuses its items only', async () => {
    const s = await seed({})
    const [c] = await owner
      .insert(collection)
      .values({ storeId: s.storeId, handle: 'final-sale', title: 'Final sale' })
      .returning()
    await owner.insert(collectionProduct).values({
      storeId: s.storeId,
      collectionId: c?.id as string,
      productId: s.mouseProductId,
    })
    await owner.insert(warrantyRule).values({
      storeId: s.storeId,
      kind: 'collection',
      collectionId: c?.id as string,
      refundAllowed: false,
    })
    await expect(ask(s, s.mouse)).rejects.toEqual(refusedWith('RETURN_REFUND_NOT_ALLOWED'))
    await expect(ask(s, s.kb)).resolves.toMatchObject({ status: 'requested' })
  })
})

describe('unboxing video and review', () => {
  it('asks a video for a damaged item, then takes it', async () => {
    const s = await seed({ unboxingVideo: true })
    await expect(ask(s, s.kb, { reason: 'damaged' })).rejects.toEqual(
      refusedWith('RETURN_VIDEO_REQUIRED'),
    )
    const r = await ask(s, s.kb, { reason: 'damaged', videoUrl: 'https://x.test/v.mp4' })
    expect(r.videoUrl).toBe('https://x.test/v.mp4')
    await expect(ask(s, s.mouse, { reason: 'quality' })).resolves.toBeTruthy()
  })

  it('"review every request" leaves an auto-approvable request waiting', async () => {
    const autoApprove = { enabled: true, reasons: ['quality' as const], maxValuePaise: 0 }
    const auto = await seed({ autoApprove })
    expect((await ask(auto, auto.kb)).status).toBe('approved')
    const review = await seed({ autoApprove, reviewEvery: true })
    expect((await ask(review, review.kb)).status).toBe('requested')
  })
})

describe('refund fee on the suggested refund', () => {
  const received = async (s: Seed) => {
    const r = await ask(s, s.kb)
    await inStore(s.storeId, (ctx) => approveReturn(ctx, r.id))
    await inStore(s.storeId, (ctx) => receiveReturn(ctx, r.id, { condition: 'good' }))
    return inStore(s.storeId, (ctx) => suggestedRefund(ctx, r.id))
  }

  it('prepaid keeps a percent, COD a flat amount', async () => {
    const fee = { codPaise: 4900, prepaidPercent: 10 }
    expect(await received(await seed({ refundFee: fee }))).toEqual({
      amountPaise: 90000,
      feePaise: 10000,
      goodsPaise: 100000,
    })
    expect(await received(await seed({ refundFee: fee }, 'cod'))).toEqual({
      amountPaise: 95100,
      feePaise: 4900,
      goodsPaise: 100000,
    })
  })

  it('no fee set: the whole value', async () => {
    const s = await seed({})
    await owner.update(store).set({ returns: defaultReturnPolicy }).where(eq(store.id, s.storeId))
    expect((await received(s)).amountPaise).toBe(100000)
  })
})
