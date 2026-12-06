/** SOURCE OF TRUTH: moving an order to another customer — tests moveOrderToCustomer (timelines, discount uses, refusals, copying the new customer's contact) and emailOwnerForOrder */
import {
  address,
  createDb,
  customer,
  customerAddress,
  customerNote,
  discount,
  discountUsage,
  order,
  orderNote,
  store,
  storeCreditEntry,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { emailOwnerForOrder, moveOrderToCustomer } from './change-customer'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

/** Order #2445 on the old record; the shopper signs in with the new email (a second record). */
async function seed() {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'w' }).returning()
  const storeId = s?.id as string
  const [old, signedIn] = await owner
    .insert(customer)
    .values([
      { storeId, name: 'Rudra', email: 'valorantrudrra@gmail.com' },
      { storeId, name: null, email: 'vorajazvir@gmail.com' },
    ])
    .returning()
  const [o] = await owner
    .insert(order)
    .values({
      storeId,
      number: 2445,
      customerId: old?.id,
      email: 'vorajazvir@gmail.com',
      status: 'open',
      subtotalPaise: 100000,
      totalPaise: 100000,
    })
    .returning()
  return {
    storeId,
    oldId: old?.id as string,
    newId: signedIn?.id as string,
    orderId: o?.id as string,
  }
}

const ctxFor =
  (storeId: string) =>
  <T>(fn: (ctx: { storeId: string; tx: never }) => Promise<T>) =>
    withStore(app, storeId, (tx) => fn({ storeId, tx: tx as never }))

describe('moveOrderToCustomer', () => {
  it('moves the order and its discount use, with a line on the order and both customers', async () => {
    const { storeId, oldId, newId, orderId } = await seed()
    const [d] = await owner
      .insert(discount)
      .values({ storeId, code: 'HELLO', method: 'percent', value: 10, title: 'Hello' })
      .returning()
    await owner
      .insert(discountUsage)
      .values({ storeId, discountId: d?.id as string, orderId, customerId: oldId, amountPaise: 1 })
    const run = ctxFor(storeId)
    const result = await run((ctx) =>
      moveOrderToCustomer(ctx, { orderId, customerId: newId, author: 'owner@w.in' }),
    )
    expect(result).toEqual({
      ok: true,
      fromCustomerId: oldId,
      toCustomerId: newId,
      changed: true,
      copied: [],
    })
    const [o] = await owner.select().from(order).where(eq(order.id, orderId))
    expect(o?.customerId).toBe(newId)
    // The order keeps the email it has.
    expect(o?.email).toBe('vorajazvir@gmail.com')
    const [use] = await owner.select().from(discountUsage)
    expect(use?.customerId).toBe(newId)
    const [note] = await owner.select().from(orderNote).where(eq(orderNote.orderId, orderId))
    expect(note?.body).toBe('Customer changed from Rudra to vorajazvir@gmail.com')
    const notes = await owner.select().from(customerNote)
    expect(notes.map((n) => [n.customerId, n.body]).sort()).toEqual(
      [
        [newId, 'Order #2445 moved here from Rudra'],
        [oldId, 'Order #2445 moved to vorajazvir@gmail.com'],
      ].sort(),
    )

    // Again: nothing to do.
    const again = await run((ctx) =>
      moveOrderToCustomer(ctx, { orderId, customerId: newId, author: 'owner@w.in' }),
    )
    expect(again.ok && again.changed).toBe(false)
  })

  it('refuses an erased or merged customer and an order paid with store credit', async () => {
    const { storeId, oldId, newId, orderId } = await seed()
    const run = ctxFor(storeId)
    await owner.update(customer).set({ mergedIntoId: oldId }).where(eq(customer.id, newId))
    expect(
      await run((ctx) => moveOrderToCustomer(ctx, { orderId, customerId: newId, author: 'a' })),
    ).toEqual({ ok: false, reason: 'customer_not_found' })
    await owner.update(customer).set({ mergedIntoId: null }).where(eq(customer.id, newId))

    await owner.insert(storeCreditEntry).values({
      storeId,
      customerId: oldId,
      amountPaise: -500,
      balanceAfterPaise: 0,
      kind: 'payment',
      reason: 'Paid order #2445',
      orderId,
    })
    expect(
      await run((ctx) => moveOrderToCustomer(ctx, { orderId, customerId: newId, author: 'a' })),
    ).toEqual({ ok: false, reason: 'store_credit' })
  })

  it('finds the other customer who has an email, never the order’s own', async () => {
    const { storeId, newId, orderId } = await seed()
    const run = ctxFor(storeId)
    const found = await run((ctx) =>
      emailOwnerForOrder(ctx, { orderId, email: ' VoraJazvir@gmail.com ' }),
    )
    expect(found?.id).toBe(newId)
    expect(
      await run((ctx) => emailOwnerForOrder(ctx, { orderId, email: 'valorantrudrra@gmail.com' })),
    ).toBeNull()
    expect(
      await run((ctx) => emailOwnerForOrder(ctx, { orderId, email: 'nobody@x.in' })),
    ).toBeNull()
  })

  describe('copyContact', () => {
    /**
     * The new customer has an email, a phone and a default address in Delhi; the order still
     * has the old customer's contact and a Mumbai parcel address.
     */
    async function seedWithContact(fulfillmentStatus: 'unfulfilled' | 'shipped') {
      const ids = await seed()
      await owner
        .update(customer)
        .set({ name: 'Jazvir', phone: '9876543210' })
        .where(eq(customer.id, ids.newId))
      await owner.insert(customerAddress).values({
        storeId: ids.storeId,
        customerId: ids.newId,
        name: 'Jazvir Vora',
        line1: '12 Lodhi Road',
        city: 'New Delhi',
        stateCode: 'DL',
        pincode: '110003',
        phone: '9876543210',
        isDefault: true,
      })
      const [old] = await owner
        .insert(address)
        .values({
          storeId: ids.storeId,
          name: 'Rudra',
          line1: '1 Marine Drive',
          city: 'Mumbai',
          stateCode: 'MH',
          pincode: '400001',
          phone: '9123456780',
        })
        .returning()
      await owner
        .update(order)
        .set({
          email: 'valorantrudrra@gmail.com',
          phone: '9123456780',
          shippingAddressId: old?.id,
          fulfillmentStatus,
        })
        .where(eq(order.id, ids.orderId))
      return { ...ids, oldAddressId: old?.id as string }
    }

    const copyContact = { secret: 'test-secret', lockTax: false }

    it("puts the new customer's email, phone and default address on an unpacked order", async () => {
      const { storeId, newId, orderId } = await seedWithContact('unfulfilled')
      const result = await ctxFor(storeId)((ctx) =>
        moveOrderToCustomer(ctx, { orderId, customerId: newId, author: 'a', copyContact }),
      )
      expect(result.ok && result.copied).toEqual(['email', 'phone', 'address'])
      const [o] = await owner.select().from(order).where(eq(order.id, orderId))
      expect(o?.customerId).toBe(newId)
      expect(o?.email).toBe('vorajazvir@gmail.com')
      expect(o?.phone).toBe('9876543210')
      // Billing followed the shipping address before and still does.
      expect(o?.billingAddressId).toBeNull()
      const [ship] = await owner
        .select()
        .from(address)
        .where(eq(address.id, o?.shippingAddressId as string))
      expect(ship).toMatchObject({ name: 'Jazvir Vora', city: 'New Delhi', pincode: '110003' })
      const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, orderId))
      expect(notes.map((n) => n.body)).toContain(
        'Customer changed from Rudra to Jazvir and used their email, phone and shipping address',
      )
    })

    it('keeps the shipped address on a packed order and a separate billing address', async () => {
      const { storeId, newId, orderId, oldAddressId } = await seedWithContact('shipped')
      const [bill] = await owner
        .insert(address)
        .values({
          storeId,
          name: 'Rudra Pvt Ltd',
          line1: '9 Nariman Point',
          city: 'Mumbai',
          stateCode: 'MH',
          pincode: '400021',
          phone: '9123456780',
        })
        .returning()
      await owner.update(order).set({ billingAddressId: bill?.id }).where(eq(order.id, orderId))
      const result = await ctxFor(storeId)((ctx) =>
        moveOrderToCustomer(ctx, { orderId, customerId: newId, author: 'a', copyContact }),
      )
      expect(result.ok && result.copied).toEqual(['email', 'phone'])
      const [o] = await owner.select().from(order).where(eq(order.id, orderId))
      expect(o?.email).toBe('vorajazvir@gmail.com')
      expect(o?.phone).toBe('9876543210')
      expect(o?.shippingAddressId).toBe(oldAddressId)
      expect(o?.billingAddressId).toBe(bill?.id)
      const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, orderId))
      expect(notes.map((n) => n.body)).toContain(
        'Customer changed from Rudra to Jazvir and used their email and phone',
      )
    })

    it('left off, the order keeps its own contact and address', async () => {
      const { storeId, newId, orderId, oldAddressId } = await seedWithContact('unfulfilled')
      const result = await ctxFor(storeId)((ctx) =>
        moveOrderToCustomer(ctx, { orderId, customerId: newId, author: 'a' }),
      )
      expect(result.ok && result.copied).toEqual([])
      const [o] = await owner.select().from(order).where(eq(order.id, orderId))
      expect(o?.customerId).toBe(newId)
      expect(o?.email).toBe('valorantrudrra@gmail.com')
      expect(o?.phone).toBe('9123456780')
      expect(o?.shippingAddressId).toBe(oldAddressId)
      const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, orderId))
      expect(notes.map((n) => n.body)).toEqual(['Customer changed from Rudra to Jazvir'])
    })
  })
})
