/** SOURCE OF TRUTH: tests for the post-purchase offer's order edit — WHAT: one tap adds the item to an unpaid cash on delivery order at the offer price (totals, the COD amount, the timeline and the shopper's notice follow), a repeat or parallel tap adds it once, and prepaid, late or unknown items are refused with the order unchanged / WHY: the order's money moves only through the staff edit, under the order's lock */
import {
  cartUpsellEvent,
  createDb,
  inventoryLevel,
  order,
  orderLine,
  orderNote,
  outboxEvent,
  payment,
  product,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { convertDraft, createDraft } from '../order/drafts'
import type { CartPostPurchase } from './offer-schemas'
import { addPostPurchaseItem, PostPurchaseRefused, postPurchaseView } from './post-purchase'
import { defaultCartDrawerConfig } from './schemas'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

const shipping = {
  name: 'Raj',
  line1: '1B Main Road',
  city: 'Bengaluru',
  stateCode: 'KA',
  pincode: '560037',
  phone: '9777922152',
}

async function seed() {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'Waimers' }).returning()
  if (!s) throw new Error('seed')
  const [pad, cable] = await owner
    .insert(product)
    .values([
      { storeId: s.id, handle: 'pad', title: 'Glasspad', status: 'active' },
      { storeId: s.id, handle: 'cable', title: 'Paracord cable', status: 'active' },
    ])
    .returning()
  if (!pad || !cable) throw new Error('seed')
  const [black, coil] = await owner
    .insert(variant)
    .values([
      { storeId: s.id, productId: pad.id, title: 'Black', pricePaise: 100_000 },
      { storeId: s.id, productId: cable.id, title: 'Coiled', pricePaise: 49_900 },
    ])
    .returning()
  if (!black || !coil) throw new Error('seed')
  await owner.insert(inventoryLevel).values([
    { storeId: s.id, variantId: black.id, onHand: 10 },
    { storeId: s.id, variantId: coil.id, onHand: 5 },
  ])
  return { storeId: s.id, black: black.id, cable: cable.id, coil: coil.id }
}

/** An open order for 1 × Black, cash on delivery (or prepaid by a fake gateway). */
async function placed(storeId: string, black: string, method: 'cod' | 'fake' = 'cod') {
  return withStore(app, storeId, async (tx) => {
    const ctx = { storeId, tx }
    const d = await createDraft(ctx, {
      email: 'raj@example.in',
      shipping,
      lines: [{ variantId: black, quantity: 1 }],
      discountPaise: 0,
      shippingPaise: 0,
    })
    await convertDraft(ctx, d.id, { paymentMethod: method })
    if (method === 'fake') {
      await tx.update(order).set({ checkoutPaidAt: new Date() }).where(eq(order.id, d.id))
    }
    return d.id
  })
}

const offer = (cable: string): CartPostPurchase => ({
  ...defaultCartDrawerConfig().postPurchase,
  enabled: true,
  productIds: [cable],
  discount: { method: 'percent', value: 1000 },
  windowMinutes: 30,
})

const add = (
  storeId: string,
  pp: CartPostPurchase,
  orderId: string,
  variantId: string,
  now?: Date,
) =>
  withStore(app, storeId, (tx) =>
    addPostPurchaseItem({ storeId, tx }, pp, { orderId, variantId }, now),
  )

describe('post-purchase add to order', () => {
  it('adds one unit at the offer price; totals, the COD amount and the timeline follow', async () => {
    const { storeId, black, cable, coil } = await seed()
    const id = await placed(storeId, black)
    const before = (await owner.select().from(order).where(eq(order.id, id)))[0]
    const view = await withStore(app, storeId, async (tx) =>
      postPurchaseView({ storeId, tx }, offer(cable), before as typeof order.$inferSelect),
    )
    expect(view?.items[0]?.variants[0]).toMatchObject({ id: coil, offerPaise: 44_910 })
    const r = await add(storeId, offer(cable), id, coil)
    expect(r.added).toBe(true)
    const lines = await owner.select().from(orderLine).where(eq(orderLine.orderId, id))
    expect(lines.find((l) => l.variantId === coil)).toMatchObject({
      quantity: 1,
      unitPricePaise: 44_910,
    })
    const [after] = await owner.select().from(order).where(eq(order.id, id))
    expect(after?.totalPaise).toBe((before?.totalPaise ?? 0) + 44_910)
    expect(r.totalPaise).toBe(after?.totalPaise)
    const cod = (await owner.select().from(payment).where(eq(payment.orderId, id))).filter(
      (p) => p.provider === 'cod',
    )
    for (const p of cod) expect(p.amountPaise).toBe(after?.totalPaise)
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, id))
    expect(notes.at(-1)?.body).toContain('Paracord cable')
    const outbox = (await owner.select().from(outboxEvent)).filter(
      (e) => (e.payload as { orderId?: string }).orderId === id,
    )
    expect(outbox.map((e) => e.type)).toContain('order.edited')
    const events = await owner.select().from(cartUpsellEvent)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ kind: 'post_purchase_add', amountPaise: 44_910 })
  })

  it('a repeat tap and two parallel taps add the item once', async () => {
    const { storeId, black, cable, coil } = await seed()
    const id = await placed(storeId, black)
    const results = await Promise.all([
      add(storeId, offer(cable), id, coil),
      add(storeId, offer(cable), id, coil),
    ])
    expect(results.filter((r) => r.added)).toHaveLength(1)
    expect((await add(storeId, offer(cable), id, coil)).added).toBe(false)
    const lines = await owner.select().from(orderLine).where(eq(orderLine.orderId, id))
    expect(lines.filter((l) => l.variantId === coil)).toHaveLength(1)
  })

  it('refuses prepaid, late and unoffered adds and leaves the order as it was', async () => {
    const { storeId, black, cable, coil } = await seed()
    const prepaid = await placed(storeId, black, 'fake')
    await expect(add(storeId, offer(cable), prepaid, coil)).rejects.toMatchObject({
      reason: 'not_cod',
    })
    const id = await placed(storeId, black)
    const late = new Date(Date.now() + 31 * 60_000)
    await expect(add(storeId, offer(cable), id, coil, late)).rejects.toBeInstanceOf(
      PostPurchaseRefused,
    )
    await expect(add(storeId, offer(cable), id, black)).rejects.toMatchObject({
      reason: 'not_offered',
    })
    const lines = await owner.select().from(orderLine).where(eq(orderLine.orderId, id))
    expect(lines.map((l) => l.variantId)).toEqual([black])
    expect(await owner.select().from(cartUpsellEvent)).toEqual([])
  })
})
