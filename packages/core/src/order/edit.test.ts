/** SOURCE OF TRUTH: tests for staff cancel (and the Orders list's bulk cancel of orders with nothing to refund), taking over an imported order, and order editing — WHAT: cancel with restock/refund choices (native and imported), takeover stock, edit add/remove/quantity with the balance going up and down / WHY: issues 801 and 802 */
import {
  address,
  createDb,
  fulfillmentOrder,
  fulfillmentOrderLine,
  giftCard,
  inventoryLevel,
  order,
  orderLine,
  orderNote,
  outboxEvent,
  payment,
  product,
  refund,
  store,
  storeCreditEntry,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { OutOfStock } from '../errors'
import { FakePaymentProvider } from '../providers/payment'
import { convertDraft, createDraft } from './drafts'
import { duplicateOrderAsDraft } from './duplicate'
import { editOrder, previewOrderEdit } from './edit'
import { OrderEditRefused, OrderEditSchema } from './edit-plan'
import { cancelsWithoutRefund } from './edit-rules'
import { ORDER_EDIT_REFUND_REASON } from './edit-settle'
import { recomputeOrderStatuses } from './recompute'
import { RefundNotAllowed } from './refund'
import { CancellationChargeRefused, cancelOrderByStaff } from './staff-cancel'
import { takeOverImportedOrder } from './takeover'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

const STAFF = 'owner@waimers.in'
const gateway = () => new FakePaymentProvider()

async function seed() {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'Waimers' }).returning()
  if (!s) throw new Error('seed')
  const [p] = await owner
    .insert(product)
    .values({ storeId: s.id, handle: 'pad', title: 'Glasspad', status: 'active' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({ storeId: s.id, productId: p?.id as string, title: 'Black', pricePaise: 100000 })
    .returning()
  const [v2] = await owner
    .insert(variant)
    .values({ storeId: s.id, productId: p?.id as string, title: 'White', pricePaise: 50000 })
    .returning()
  if (!v || !v2) throw new Error('seed')
  await owner.insert(inventoryLevel).values([
    { storeId: s.id, variantId: v.id, onHand: 10 },
    { storeId: s.id, variantId: v2.id, onHand: 4 },
  ])
  return { storeId: s.id, black: v.id, white: v2.id }
}

const shipping = {
  name: 'Raj',
  line1: '1B Main Road',
  city: 'Bengaluru',
  stateCode: 'KA',
  pincode: '560037',
  phone: '9777922152',
}

/** An open order for 2 × Black, placed like a converted draft, and paid through `fake` when asked. */
async function placed(storeId: string, black: string, opts: { paid: boolean } = { paid: true }) {
  return withStore(app, storeId, async (tx) => {
    const ctx = { storeId, tx }
    const d = await createDraft(ctx, {
      email: 'raj@example.in',
      shipping,
      lines: [{ variantId: black, quantity: 2 }],
      discountPaise: 0,
      shippingPaise: 0,
    })
    await convertDraft(ctx, d.id, { paymentMethod: opts.paid ? 'fake' : 'cod' })
    if (opts.paid) {
      await tx
        .update(payment)
        .set({ status: 'captured', providerPaymentId: 'pay_1', provider: 'fake' })
        .where(eq(payment.orderId, d.id))
      await recomputeOrderStatuses(ctx, d.id)
    }
    return d.id
  })
}

async function level(variantId: string) {
  const [l] = await owner
    .select()
    .from(inventoryLevel)
    .where(eq(inventoryLevel.variantId, variantId))
  return { onHand: l?.onHand ?? 0, reserved: l?.reserved ?? 0 }
}

async function orderRow(id: string) {
  const [o] = await owner.select().from(order).where(eq(order.id, id))
  if (!o) throw new Error('missing order')
  return o
}

async function events(orderId: string) {
  const rows = await owner.select().from(outboxEvent)
  return rows
    .filter((r) => (r.payload as { orderId?: string }).orderId === orderId)
    .map((r) => r.type)
}

/** An open, paid order the Shopify import wrote: no stock held, a `shopify` payment. */
async function imported(storeId: string, black: string) {
  const [a] = await owner
    .insert(address)
    .values({ storeId, ...shipping })
    .returning()
  const [o] = await owner
    .insert(order)
    .values({
      storeId,
      number: 2331,
      status: 'open',
      paymentStatus: 'paid',
      fulfillmentStatus: 'unfulfilled',
      checkoutPaidAt: new Date(),
      subtotalPaise: 200000,
      totalPaise: 200000,
      email: 'krishna@example.in',
      shippingAddressId: a?.id,
      importedFrom: 'shopify',
      importMeta: {
        name: '#2331',
        financialStatus: 'paid',
        fulfillmentStatus: 'unfulfilled',
        paymentMethod: 'Razorpay',
      },
    })
    .returning()
  if (!o) throw new Error('seed')
  await owner.insert(orderLine).values({
    storeId,
    orderId: o.id,
    variantId: black,
    title: 'Glasspad',
    variantTitle: 'Black',
    quantity: 2,
    unitPricePaise: 100000,
  })
  await owner.insert(payment).values({
    storeId,
    orderId: o.id,
    provider: 'shopify',
    providerRef: '#2331',
    status: 'captured',
    amountPaise: 200000,
  })
  return o.id
}

describe('cancelOrderByStaff', () => {
  it('cancels a paid order, restocks, refunds to the original payment and records it', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    expect(await level(black)).toEqual({ onHand: 10, reserved: 2 })
    const g = gateway()
    await withStore(app, storeId, (tx) =>
      cancelOrderByStaff(
        { storeId, tx },
        {
          orderId: id,
          reason: 'Changed mind',
          restock: true,
          notifyCustomer: true,
          refund: 'original',
          author: STAFF,
        },
        [g],
      ),
    )
    const o = await orderRow(id)
    expect(o.status).toBe('cancelled')
    expect(o.paymentStatus).toBe('refunded')
    expect(await level(black)).toEqual({ onHand: 10, reserved: 0 })
    expect(g.calls).toEqual(['refund:pay_1:200000'])
    const [r] = await owner.select().from(refund).where(eq(refund.orderId, id))
    expect(r?.status).toBe('processed')
    expect(await events(id)).toEqual(
      expect.arrayContaining(['order.cancel_notice', 'refund.created']),
    )
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, id))
    expect(notes.at(-1)?.body).toContain('Reason: Changed mind')
    expect(notes.at(-1)?.author).toBe(STAFF)
  })

  it('stores the picked reason code and its note (#125)', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    await withStore(app, storeId, (tx) =>
      cancelOrderByStaff(
        { storeId, tx },
        {
          orderId: id,
          reasonCode: 'inventory',
          reason: 'Supplier delayed',
          restock: true,
          notifyCustomer: false,
          refund: 'manual',
          author: STAFF,
        },
        [gateway()],
      ),
    )
    const o = await orderRow(id)
    expect(o.cancelReason).toBe('inventory')
    expect(o.cancelNote).toBe('Supplier delayed')
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, id))
    expect(notes.at(-1)?.body).toContain('Reason: Out of stock. Note: Supplier delayed.')
  })

  it('writes stock off without restock, records a manual refund and stays quiet when asked', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    const g = gateway()
    await withStore(app, storeId, (tx) =>
      cancelOrderByStaff(
        { storeId, tx },
        { orderId: id, restock: false, notifyCustomer: false, refund: 'manual', author: STAFF },
        [g],
      ),
    )
    expect(await level(black)).toEqual({ onHand: 8, reserved: 0 })
    expect(g.calls).toEqual([])
    const [r] = await owner.select().from(refund).where(eq(refund.orderId, id))
    expect(r?.status).toBe('manual')
    const types = await events(id)
    expect(types).toContain('order.cancelled')
    expect(types).not.toContain('order.cancel_notice')
  })

  it('records a refund already sent by UPI with its reference, never asking the gateway (27 Dec 2026)', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    const g = gateway()
    await withStore(app, storeId, (tx) =>
      cancelOrderByStaff(
        { storeId, tx },
        {
          orderId: id,
          reasonCode: 'customer',
          restock: true,
          notifyCustomer: false,
          refund: 'manual',
          refundMethod: 'upi',
          refundReference: ' 4321UTR ',
          author: STAFF,
        },
        [g],
      ),
    )
    expect(g.calls).toEqual([])
    const o = await orderRow(id)
    expect(o.status).toBe('cancelled')
    expect(o.paymentStatus).toBe('refunded')
    const rows = await owner.select().from(refund).where(eq(refund.orderId, id))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      status: 'manual',
      method: 'upi',
      amountPaise: 200000,
      reason: 'Customer changed their mind (ref 4321UTR)',
    })
    expect(await events(id)).toContain('refund.created')
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, id))
    expect(notes.at(-1)?.body).toContain('marked as refunded by hand (UPI, ref 4321UTR).')
  })

  it('keeps the method and reference off a refund that went another route', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    await withStore(app, storeId, (tx) =>
      cancelOrderByStaff(
        { storeId, tx },
        {
          orderId: id,
          restock: true,
          notifyCustomer: false,
          refund: 'original',
          refundMethod: 'cash',
          refundReference: 'X1',
          author: STAFF,
        },
        [gateway()],
      ),
    )
    const [r] = await owner.select().from(refund).where(eq(refund.orderId, id))
    expect(r).toMatchObject({ status: 'processed', method: null, reason: 'Order cancelled' })
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, id))
    expect(notes.at(-1)?.body).not.toContain('X1')
  })

  it('takes an open imported order over first, and refuses a gateway refund of its Shopify payment', async () => {
    const { storeId, black } = await seed()
    const id = await imported(storeId, black)
    await expect(
      withStore(app, storeId, (tx) =>
        cancelOrderByStaff(
          { storeId, tx },
          { orderId: id, restock: false, notifyCustomer: false, refund: 'original', author: STAFF },
          [gateway()],
        ),
      ),
    ).rejects.toBeInstanceOf(RefundNotAllowed)
    // Rolled back: still imported, stock untouched.
    expect((await orderRow(id)).importedFrom).toBe('shopify')
    expect(await level(black)).toEqual({ onHand: 10, reserved: 0 })

    await withStore(app, storeId, (tx) =>
      cancelOrderByStaff(
        { storeId, tx },
        { orderId: id, restock: false, notifyCustomer: false, refund: 'manual', author: STAFF },
        [gateway()],
      ),
    )
    const o = await orderRow(id)
    expect(o.status).toBe('cancelled')
    expect(o.importedFrom).toBeNull()
    expect(o.importMeta?.takenOver?.source).toBe('shopify')
    // Restock off: the units held at takeover are written off again, availability as imported.
    expect(await level(black)).toEqual({ onHand: 10, reserved: 0 })
    const [r] = await owner.select().from(refund).where(eq(refund.orderId, id))
    expect(r).toMatchObject({ status: 'manual', amountPaise: 200000 })
  })

  it("gives the money back as store credit: onto the customer's balance, recorded as the refund", async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    const g = gateway()
    await withStore(app, storeId, (tx) =>
      cancelOrderByStaff(
        { storeId, tx },
        {
          orderId: id,
          restock: true,
          notifyCustomer: false,
          refund: 'store_credit',
          author: STAFF,
          settingsSecret: 'test-secret-test-secret-test-secret',
        },
        [g],
      ),
    )
    expect(g.calls).toEqual([])
    const rows = await owner.select().from(refund).where(eq(refund.orderId, id))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ method: 'store_credit', status: 'manual', amountPaise: 200000 })
    // Store credit is never a gift card code: it lands on the shopper's balance.
    expect(await owner.select().from(giftCard).where(eq(giftCard.orderId, id))).toEqual([])
    expect(rows[0]?.giftCardId).toBeNull()
    const [entry] = await owner
      .select()
      .from(storeCreditEntry)
      .where(eq(storeCreditEntry.orderId, id))
    expect(entry).toMatchObject({ kind: 'refund', amountPaise: 200000 })
    expect((await orderRow(id)).paymentStatus).toBe('refunded')
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, id))
    expect(notes.at(-1)?.body).toContain('given back as store credit')
  })

  it('says what was kept when the merchant chooses no refund', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    await withStore(app, storeId, (tx) =>
      cancelOrderByStaff(
        { storeId, tx },
        { orderId: id, restock: true, notifyCustomer: false, refund: 'none', author: STAFF },
        [gateway()],
      ),
    )
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, id))
    expect(notes.at(-1)?.body).toContain('Not refunded: ₹2,000.00 left to refund.')
    expect(notes.at(-1)?.body).not.toContain('Nothing to refund')
  })

  it('puts an imported order’s items back on sale when restock is on', async () => {
    const { storeId, black } = await seed()
    const id = await imported(storeId, black)
    await withStore(app, storeId, (tx) =>
      cancelOrderByStaff(
        { storeId, tx },
        { orderId: id, restock: true, notifyCustomer: false, refund: 'none', author: STAFF },
        [],
      ),
    )
    expect(await level(black)).toEqual({ onHand: 12, reserved: 0 })
    expect(await owner.select().from(refund).where(eq(refund.orderId, id))).toHaveLength(0)
  })
})

describe('cancelOrderByStaff: keep a cancellation charge (22 Dec 2026)', () => {
  it('keeps 5% and refunds the rest to the original payment', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    const g = gateway()
    await withStore(app, storeId, (tx) =>
      cancelOrderByStaff(
        { storeId, tx },
        {
          orderId: id,
          restock: true,
          notifyCustomer: false,
          refund: 'original',
          cancellationCharge: { percent: 5 },
          author: STAFF,
        },
        [g],
      ),
    )
    // ₹2,000 paid: ₹100 kept, ₹1,900 back through the gateway.
    expect(g.calls).toEqual(['refund:pay_1:190000'])
    const rows = await owner.select().from(refund).where(eq(refund.orderId, id))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ status: 'processed', amountPaise: 190000 })
    const o = await orderRow(id)
    expect(o.status).toBe('cancelled')
    expect(o.paymentStatus).toBe('partially_refunded')
    expect(await events(id)).toContain('refund.created')
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, id))
    expect(notes.at(-1)?.body).toContain(
      'Cancellation charge ₹100.00 kept, ₹1,900.00 refunded to the original payment.',
    )
  })

  it('rounds a percent to whole paise on the server', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    const g = gateway()
    await withStore(app, storeId, (tx) =>
      cancelOrderByStaff(
        { storeId, tx },
        {
          orderId: id,
          restock: true,
          notifyCustomer: false,
          refund: 'original',
          // 2.333% of 200000 = 4666 paise.
          cancellationCharge: { percent: 2.333 },
          author: STAFF,
        },
        [g],
      ),
    )
    expect(g.calls).toEqual(['refund:pay_1:195334'])
  })

  it('keeps a typed amount and records the rest as refunded by hand', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    const g = gateway()
    await withStore(app, storeId, (tx) =>
      cancelOrderByStaff(
        { storeId, tx },
        {
          orderId: id,
          restock: true,
          notifyCustomer: false,
          refund: 'manual',
          cancellationCharge: { amountPaise: 25000 },
          author: STAFF,
        },
        [g],
      ),
    )
    expect(g.calls).toEqual([])
    const [r] = await owner.select().from(refund).where(eq(refund.orderId, id))
    expect(r).toMatchObject({ status: 'manual', amountPaise: 175000 })
    expect((await orderRow(id)).paymentStatus).toBe('partially_refunded')
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, id))
    expect(notes.at(-1)?.body).toContain(
      'Cancellation charge ₹250.00 kept, ₹1,750.00 marked as refunded by hand.',
    )
  })

  it.each([
    ['the whole amount', { amountPaise: 200000 }],
    ['more than was paid', { amountPaise: 200001 }],
    ['zero', { amountPaise: 0 }],
    ['a negative amount', { amountPaise: -100 }],
    ['part of a paisa', { amountPaise: 10.5 }],
    ['0%', { percent: 0 }],
    ['100%', { percent: 100 }],
    ['a negative percent', { percent: -5 }],
    ['a percent that rounds to nothing', { percent: 0.0001 }],
  ])('refuses a charge of %s and changes nothing', async (_, charge) => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    const g = gateway()
    await expect(
      withStore(app, storeId, (tx) =>
        cancelOrderByStaff(
          { storeId, tx },
          {
            orderId: id,
            restock: true,
            notifyCustomer: false,
            refund: 'original',
            cancellationCharge: charge,
            author: STAFF,
          },
          [g],
        ),
      ),
    ).rejects.toBeInstanceOf(CancellationChargeRefused)
    expect(g.calls).toEqual([])
    expect((await orderRow(id)).status).toBe('open')
    expect(await owner.select().from(refund).where(eq(refund.orderId, id))).toHaveLength(0)
  })

  it('refuses a charge with Refund later, and on an order with nothing paid', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    await expect(
      withStore(app, storeId, (tx) =>
        cancelOrderByStaff(
          { storeId, tx },
          {
            orderId: id,
            restock: true,
            notifyCustomer: false,
            refund: 'none',
            cancellationCharge: { percent: 5 },
            author: STAFF,
          },
          [gateway()],
        ),
      ),
    ).rejects.toBeInstanceOf(CancellationChargeRefused)
    expect((await orderRow(id)).status).toBe('open')

    const unpaid = await placed(storeId, black, { paid: false })
    await expect(
      withStore(app, storeId, (tx) =>
        cancelOrderByStaff(
          { storeId, tx },
          {
            orderId: unpaid,
            restock: true,
            notifyCustomer: false,
            refund: 'manual',
            cancellationCharge: { amountPaise: 100 },
            author: STAFF,
          },
          [gateway()],
        ),
      ),
    ).rejects.toBeInstanceOf(CancellationChargeRefused)
    expect((await orderRow(unpaid)).status).toBe('open')
  })
})

describe('bulk cancel: only orders with nothing to refund (#1408)', () => {
  /** The refusal the list counts as skipped (BAD_REQUEST with this code over the API). */
  const NEEDS_REFUND = { code: 'ORDER_NEEDS_REFUND_DECISION' }
  /** The list's "Cancel orders": the order page's cancel, nothing refunded, guarded. */
  const bulk = (storeId: string, orderId: string, g = gateway()) =>
    withStore(app, storeId, (tx) =>
      cancelOrderByStaff(
        { storeId, tx },
        {
          orderId,
          restock: true,
          notifyCustomer: true,
          refund: 'none',
          onlyWithoutRefund: true,
          author: STAFF,
        },
        [g],
      ),
    )

  it('cancels an unpaid cash-on-delivery order and gives its stock back', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black, { paid: false })
    expect((await orderRow(id)).paymentStatus).toBe('unpaid')
    await bulk(storeId, id)
    const o = await orderRow(id)
    expect(o.status).toBe('cancelled')
    expect(await level(black)).toEqual({ onHand: 10, reserved: 0 })
    expect(await owner.select().from(refund).where(eq(refund.orderId, id))).toEqual([])
    expect(await events(id)).toContain('order.cancel_notice')
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, id))
    expect(notes.at(-1)?.body).toContain('Nothing to refund.')
  })

  it('refuses a paid order and changes nothing: its page asks how the money goes back', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    const g = gateway()
    await expect(bulk(storeId, id, g)).rejects.toMatchObject(NEEDS_REFUND)
    const o = await orderRow(id)
    expect(o.status).toBe('open')
    expect(o.paymentStatus).toBe('paid')
    expect(await level(black)).toEqual({ onHand: 10, reserved: 2 })
    expect(g.calls).toEqual([])
    expect(await events(id)).not.toContain('order.cancel_notice')
  })

  it('refuses an order whose status still reads unpaid but holds captured money', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black, { paid: false })
    // A capture the derived status has not caught up with: the refundable amount still counts.
    await owner
      .update(payment)
      .set({ status: 'captured', providerPaymentId: 'pay_1', provider: 'fake' })
      .where(eq(payment.orderId, id))
    await expect(bulk(storeId, id)).rejects.toMatchObject(NEEDS_REFUND)
    expect((await orderRow(id)).status).toBe('open')
  })

  it('refuses an imported order: it is taken over on its own page first', async () => {
    const { storeId, black } = await seed()
    const id = await imported(storeId, black)
    await owner.update(order).set({ paymentStatus: 'unpaid' }).where(eq(order.id, id))
    await expect(bulk(storeId, id)).rejects.toMatchObject(NEEDS_REFUND)
    const o = await orderRow(id)
    expect(o.status).toBe('open')
    expect(o.importedFrom).toBe('shopify')
  })

  it('the shared rule: unpaid or fully refunded, open, not shipped, worked here', () => {
    const o = {
      importedFrom: null,
      status: 'open',
      fulfillmentStatus: 'unfulfilled',
      paymentStatus: 'unpaid',
    }
    expect(cancelsWithoutRefund(o)).toBe(true)
    expect(cancelsWithoutRefund({ ...o, paymentStatus: 'refunded' })).toBe(true)
    expect(cancelsWithoutRefund({ ...o, fulfillmentStatus: 'partially_fulfilled' })).toBe(true)
    for (const paymentStatus of [
      'paid',
      'partially_paid',
      'partially_refunded',
      'refund_needed',
      'authorized',
    ]) {
      expect(cancelsWithoutRefund({ ...o, paymentStatus })).toBe(false)
    }
    expect(cancelsWithoutRefund({ ...o, fulfillmentStatus: 'shipped' })).toBe(false)
    expect(cancelsWithoutRefund({ ...o, status: 'cancelled' })).toBe(false)
    expect(cancelsWithoutRefund({ ...o, importedFrom: 'shopify' })).toBe(false)
  })
})

describe('takeOverImportedOrder', () => {
  it('makes the order workable without changing available stock, and notes it', async () => {
    const { storeId, black } = await seed()
    const id = await imported(storeId, black)
    await withStore(app, storeId, (tx) => takeOverImportedOrder({ storeId, tx }, id, STAFF))
    const o = await orderRow(id)
    expect(o.importedFrom).toBeNull()
    expect(o.importMeta?.takenOver).toMatchObject({ by: STAFF, source: 'shopify' })
    expect(o.paymentStatus).toBe('paid')
    // On hand and committed both +2: available (10) is what the import said.
    expect(await level(black)).toEqual({ onHand: 12, reserved: 2 })
    const parcels = await owner
      .select()
      .from(fulfillmentOrder)
      .where(eq(fulfillmentOrder.orderId, id))
    expect(parcels).toHaveLength(1)
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, id))
    expect(notes[0]?.body).toContain('Imported from Shopify')
    // A second call is harmless.
    await withStore(app, storeId, (tx) => takeOverImportedOrder({ storeId, tx }, id, STAFF))
    expect(await level(black)).toEqual({ onHand: 12, reserved: 2 })
  })

  it('refuses imported history (shipped)', async () => {
    const { storeId, black } = await seed()
    const id = await imported(storeId, black)
    await owner.update(order).set({ fulfillmentStatus: 'fulfilled' }).where(eq(order.id, id))
    await expect(
      withStore(app, storeId, (tx) => takeOverImportedOrder({ storeId, tx }, id, STAFF)),
    ).rejects.toMatchObject({ code: 'ORDER_NOT_TAKEABLE' })
  })
})

const edit = (input: unknown) => OrderEditSchema.parse(input)

describe('editOrder', () => {
  it('adds an item: stock held, totals up, a balance the customer is asked for', async () => {
    const { storeId, black, white } = await seed()
    const id = await placed(storeId, black)
    const input = edit({ orderId: id, add: [{ variantId: white, quantity: 1 }] })
    const preview = await withStore(app, storeId, (tx) =>
      previewOrderEdit({ storeId, tx }, input, [gateway()]),
    )
    expect(preview.after.totalPaise).toBe(250000)
    expect(preview.differencePaise).toBe(50000)
    const r = await withStore(app, storeId, (tx) =>
      editOrder({ storeId, tx }, input, { refund: 'none', requestPayment: true, author: STAFF }, [
        gateway(),
      ]),
    )
    expect(r.settlement).toMatchObject({ kind: 'requested', amountPaise: 50000 })
    const o = await orderRow(id)
    expect(o).toMatchObject({ totalPaise: 250000, subtotalPaise: 250000, balanceDuePaise: 50000 })
    expect(o.paymentStatus).toBe('partially_paid')
    expect(await level(white)).toEqual({ onHand: 4, reserved: 1 })
    const lines = await owner.select().from(orderLine).where(eq(orderLine.orderId, id))
    expect(lines).toHaveLength(2)
    expect(await events(id)).toEqual(
      expect.arrayContaining(['order.edited', 'order.balance_requested']),
    )
    // Collected by hand later: the balance settles and the order is paid again.
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, id))
    expect(
      notes.some((n) => n.body.startsWith('Order edited:\n+ Added 1 × Glasspad (White)')),
    ).toBe(true)
  })

  it('lowers a quantity: stock released, the difference refunded and tagged as an edit', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    const [line] = await owner.select().from(orderLine).where(eq(orderLine.orderId, id))
    const g = gateway()
    const r = await withStore(app, storeId, (tx) =>
      editOrder(
        { storeId, tx },
        edit({ orderId: id, lines: [{ lineId: line?.id, quantity: 1 }] }),
        { refund: 'original', requestPayment: false, author: STAFF },
        [g],
      ),
    )
    expect(r.settlement).toMatchObject({ kind: 'refunded', amountPaise: 100000 })
    expect(g.calls).toEqual(['refund:pay_1:100000'])
    expect(await level(black)).toEqual({ onHand: 10, reserved: 1 })
    const [rf] = await owner.select().from(refund).where(eq(refund.orderId, id))
    expect(rf?.reason).toBe(ORDER_EDIT_REFUND_REASON)
    const o = await orderRow(id)
    expect(o.totalPaise).toBe(100000)
    const parcelLines = await owner.select().from(fulfillmentOrderLine)
    expect(parcelLines.map((l) => l.quantity)).toEqual([1])
  })

  it('removes a line, swaps in another and changes shipping and discount', async () => {
    const { storeId, black, white } = await seed()
    const id = await placed(storeId, black)
    const [line] = await owner.select().from(orderLine).where(eq(orderLine.orderId, id))
    await withStore(app, storeId, (tx) =>
      editOrder(
        { storeId, tx },
        edit({
          orderId: id,
          lines: [{ lineId: line?.id, quantity: 0 }],
          add: [{ variantId: white, quantity: 2, unitPricePaise: 60000 }],
          shippingPaise: 5000,
          discountPaise: 10000,
        }),
        { refund: 'manual', requestPayment: false, author: STAFF },
        [gateway()],
      ),
    )
    const o = await orderRow(id)
    // 2 × ₹600 − ₹100 + ₹50 = ₹1,150 against ₹2,000 paid: ₹850 back by hand.
    expect(o).toMatchObject({ subtotalPaise: 120000, discountPaise: 10000, shippingPaise: 5000 })
    expect(o.totalPaise).toBe(115000)
    expect(await level(black)).toEqual({ onHand: 10, reserved: 0 })
    expect(await level(white)).toEqual({ onHand: 4, reserved: 2 })
    const lines = await owner.select().from(orderLine).where(eq(orderLine.orderId, id))
    expect(lines.map((l) => l.variantId)).toEqual([white])
    const [rf] = await owner.select().from(refund).where(eq(refund.orderId, id))
    expect(rf).toMatchObject({ status: 'manual', amountPaise: 85000 })
  })

  it('refuses taking a packed line below what was packed, and an edit that changes nothing', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    const [line] = await owner.select().from(orderLine).where(eq(orderLine.orderId, id))
    await owner
      .update(orderLine)
      .set({ fulfilledQuantity: 1 })
      .where(eq(orderLine.id, line?.id as string))
    await expect(
      withStore(app, storeId, (tx) =>
        previewOrderEdit(
          { storeId, tx },
          edit({ orderId: id, lines: [{ lineId: line?.id, quantity: 0 }] }),
          [],
        ),
      ),
    ).rejects.toMatchObject({ reason: 'fulfilled_line' })
    await expect(
      withStore(app, storeId, (tx) => previewOrderEdit({ storeId, tx }, edit({ orderId: id }), [])),
    ).rejects.toBeInstanceOf(OrderEditRefused)
  })

  it('refuses adding more than the store has, leaving the order as it was', async () => {
    const { storeId, black, white } = await seed()
    const id = await placed(storeId, black)
    await expect(
      withStore(app, storeId, (tx) =>
        editOrder(
          { storeId, tx },
          edit({ orderId: id, add: [{ variantId: white, quantity: 9 }] }),
          { refund: 'none', requestPayment: false, author: STAFF },
          [],
        ),
      ),
    ).rejects.toBeInstanceOf(OutOfStock)
    expect((await orderRow(id)).totalPaise).toBe(200000)
  })

  it('adds a pre-order size past its stock and marks the line pre-order (size swap)', async () => {
    const { storeId, black, white } = await seed()
    const [w] = await owner
      .select({ productId: variant.productId })
      .from(variant)
      .where(eq(variant.id, white))
    await owner
      .update(product)
      .set({ preorderEnabled: true })
      .where(eq(product.id, w?.productId as string))
    const id = await placed(storeId, black)
    await withStore(app, storeId, (tx) =>
      editOrder(
        { storeId, tx },
        edit({ orderId: id, add: [{ variantId: white, quantity: 9 }] }),
        { refund: 'none', requestPayment: false, author: STAFF },
        [],
      ),
    )
    const lines = await owner.select().from(orderLine).where(eq(orderLine.orderId, id))
    expect(lines.find((l) => l.variantId === white)?.preorder).toBe(true)
    const lv = await level(white)
    expect(lv.reserved - lv.onHand).toBe(5)
  })

  it('on an unpaid cash on delivery order moves the amount to collect instead of settling', async () => {
    const { storeId, black, white } = await seed()
    const id = await placed(storeId, black, { paid: false })
    const r = await withStore(app, storeId, (tx) =>
      editOrder(
        { storeId, tx },
        edit({ orderId: id, add: [{ variantId: white, quantity: 1 }] }),
        { refund: 'none', requestPayment: true, author: STAFF },
        [],
      ),
    )
    expect(r.settlement.kind).toBe('none')
    const [p] = await owner
      .select()
      .from(payment)
      .where(and(eq(payment.orderId, id)))
    expect(p?.amountPaise).toBe(250000)
    expect((await orderRow(id)).balanceDuePaise).toBeNull()
  })

  it('reprices an existing line and labels shipping and discount (issues 917, 918, 919)', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    const [line] = await owner.select().from(orderLine).where(eq(orderLine.orderId, id))
    const input = edit({
      orderId: id,
      lines: [{ lineId: line?.id, quantity: 2, unitPricePaise: 80000 }],
      shippingPaise: 9900,
      shippingLabel: 'Bluedart',
      discountPaise: 5000,
      discountLabel: ' UPI discount ',
    })
    const preview = await withStore(app, storeId, (tx) =>
      previewOrderEdit({ storeId, tx }, input, [gateway()]),
    )
    // 2 × ₹800 − ₹50 + ₹99 = ₹1,649 against ₹2,000 paid: ₹351 owed back.
    expect(preview.after).toMatchObject({ subtotalPaise: 160000, totalPaise: 164900 })
    expect(preview.differencePaise).toBe(-35100)
    expect(preview.lines[0]).toMatchObject({
      change: 'changed',
      unitPriceBefore: 100000,
      unitPricePaise: 80000,
    })
    const r = await withStore(app, storeId, (tx) =>
      editOrder(
        { storeId, tx },
        input,
        { refund: 'manual', requestPayment: false, author: STAFF },
        [gateway()],
      ),
    )
    expect(r.settlement).toMatchObject({ kind: 'refunded', amountPaise: 35100 })
    const o = await orderRow(id)
    expect(o).toMatchObject({
      subtotalPaise: 160000,
      discountPaise: 5000,
      shippingPaise: 9900,
      totalPaise: 164900,
      discountLabel: 'UPI discount',
      shippingRateName: 'Bluedart',
    })
    // GST follows the new price: 18% inside ₹1,649.
    expect(o.taxPaise).toBe(Math.round((164900 * 18) / 118))
    const [after] = await owner.select().from(orderLine).where(eq(orderLine.orderId, id))
    expect(after).toMatchObject({ quantity: 2, unitPricePaise: 80000 })
    // Same quantity: no stock moved.
    expect(await level(black)).toEqual({ onHand: 10, reserved: 2 })
    const [rf] = await owner.select().from(refund).where(eq(refund.orderId, id))
    expect(rf).toMatchObject({ status: 'manual', amountPaise: 35100 })
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, id))
    const body = notes.map((n) => n.body).join(' ')
    expect(body).toContain('Glasspad (Black) price ₹1,000.00 → ₹800.00')
    expect(body).toContain('shipping label none → "Bluedart"')
    expect(body).toContain('discount label none → "UPI discount"')
  })

  it('raises a price: the customer owes the difference as a balance', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    const [line] = await owner.select().from(orderLine).where(eq(orderLine.orderId, id))
    const r = await withStore(app, storeId, (tx) =>
      editOrder(
        { storeId, tx },
        edit({ orderId: id, lines: [{ lineId: line?.id, quantity: 2, unitPricePaise: 125000 }] }),
        { refund: 'none', requestPayment: false, author: STAFF },
        [gateway()],
      ),
    )
    expect(r.settlement).toMatchObject({ kind: 'owed', amountPaise: 50000 })
    const o = await orderRow(id)
    expect(o).toMatchObject({ totalPaise: 250000, balanceDuePaise: 50000 })
    expect(o.paymentStatus).toBe('partially_paid')
  })

  it('saves a label on its own; the money stays as it was', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    const r = await withStore(app, storeId, (tx) =>
      editOrder(
        { storeId, tx },
        edit({ orderId: id, shippingLabel: 'Bluedart' }),
        { refund: 'none', requestPayment: false, author: STAFF },
        [],
      ),
    )
    expect(r.settlement.kind).toBe('none')
    const o = await orderRow(id)
    expect(o).toMatchObject({ totalPaise: 200000, shippingRateName: 'Bluedart' })
    // The same label again is no change.
    await expect(
      withStore(app, storeId, (tx) =>
        previewOrderEdit({ storeId, tx }, edit({ orderId: id, shippingLabel: 'Bluedart' }), []),
      ),
    ).rejects.toMatchObject({ reason: 'no_change' })
  })

  it('edits a shipped order: the sent parcel keeps its money, added items go in a new parcel', async () => {
    const { storeId, black, white } = await seed()
    const id = await withStore(app, storeId, async (tx) => {
      const ctx = { storeId, tx }
      const d = await createDraft(ctx, {
        email: 'raj@example.in',
        shipping,
        lines: [{ variantId: black, quantity: 2 }],
        discountPaise: 0,
        shippingPaise: 10000,
      })
      await convertDraft(ctx, d.id, { paymentMethod: 'fake' })
      await tx
        .update(payment)
        .set({ status: 'captured', providerPaymentId: 'pay_1', provider: 'fake' })
        .where(eq(payment.orderId, d.id))
      return d.id
    })
    // Packed and handed over: every unit fulfilled, the parcel closed.
    await owner.update(orderLine).set({ fulfilledQuantity: 2 }).where(eq(orderLine.orderId, id))
    await owner.update(fulfillmentOrderLine).set({ fulfilledQuantity: 2 })
    await owner
      .update(fulfillmentOrder)
      .set({ status: 'fulfilled' })
      .where(eq(fulfillmentOrder.orderId, id))
    await withStore(app, storeId, (tx) => recomputeOrderStatuses({ storeId, tx }, id))
    expect((await orderRow(id)).fulfillmentStatus).toBe('fulfilled')
    const [sent] = await owner
      .select()
      .from(fulfillmentOrder)
      .where(eq(fulfillmentOrder.orderId, id))
    const [line] = await owner.select().from(orderLine).where(eq(orderLine.orderId, id))

    // Below what was sent is still refused: that is a return.
    await expect(
      withStore(app, storeId, (tx) =>
        previewOrderEdit(
          { storeId, tx },
          edit({ orderId: id, lines: [{ lineId: line?.id, quantity: 1 }] }),
          [],
        ),
      ),
    ).rejects.toMatchObject({ reason: 'fulfilled_line' })

    await withStore(app, storeId, (tx) =>
      editOrder(
        { storeId, tx },
        edit({ orderId: id, add: [{ variantId: white, quantity: 1 }] }),
        { refund: 'none', requestPayment: false, author: STAFF },
        [gateway()],
      ),
    )
    const o = await orderRow(id)
    expect(o.totalPaise).toBe(260000)
    const parcels = await owner
      .select()
      .from(fulfillmentOrder)
      .where(eq(fulfillmentOrder.orderId, id))
    const kept = parcels.find((p) => p.id === sent?.id)
    const fresh = parcels.find((p) => p.id !== sent?.id)
    // The sent parcel still bills what went out with it, shipping included.
    expect(kept).toMatchObject({
      status: 'fulfilled',
      totalPaise: sent?.totalPaise,
      shippingPaise: sent?.shippingPaise,
      taxPaise: sent?.taxPaise,
    })
    expect(fresh).toMatchObject({ status: 'open', totalPaise: 50000, shippingPaise: 0 })
    expect(o.taxPaise).toBe((kept?.taxPaise ?? 0) + (fresh?.taxPaise ?? 0))
    expect(await level(white)).toEqual({ onHand: 4, reserved: 1 })
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, id))
    expect(notes.some((n) => n.body.startsWith('Order edited after shipping'))).toBe(true)
  })

  it('refuses a cancelled order', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    await owner.update(order).set({ status: 'cancelled' }).where(eq(order.id, id))
    await expect(
      withStore(app, storeId, (tx) =>
        previewOrderEdit({ storeId, tx }, edit({ orderId: id, shippingLabel: 'Bluedart' }), []),
      ),
    ).rejects.toMatchObject({ reason: 'not_editable' })
  })

  it('edits a delivered (completed) order: the new item goes in a new parcel and fulfilment reopens (#1014)', async () => {
    const { storeId, black, white } = await seed()
    const id = await placed(storeId, black)
    // Packed, handed over and marked delivered: the order completes.
    await owner.update(orderLine).set({ fulfilledQuantity: 2 }).where(eq(orderLine.orderId, id))
    await owner.update(fulfillmentOrderLine).set({ fulfilledQuantity: 2 })
    await owner
      .update(fulfillmentOrder)
      .set({ status: 'fulfilled' })
      .where(eq(fulfillmentOrder.orderId, id))
    await owner.update(order).set({ deliveredAt: new Date() }).where(eq(order.id, id))
    await withStore(app, storeId, (tx) => recomputeOrderStatuses({ storeId, tx }, id))
    expect(await orderRow(id)).toMatchObject({
      status: 'completed',
      fulfillmentStatus: 'delivered',
    })

    await withStore(app, storeId, (tx) =>
      editOrder(
        { storeId, tx },
        edit({ orderId: id, add: [{ variantId: white, quantity: 1 }] }),
        { refund: 'none', requestPayment: false, author: STAFF, note: 'Forgot the white one' },
        [gateway()],
      ),
    )
    const o = await orderRow(id)
    expect(o).toMatchObject({
      status: 'open',
      fulfillmentStatus: 'partially_fulfilled',
      totalPaise: 250000,
    })
    const parcels = await owner
      .select()
      .from(fulfillmentOrder)
      .where(eq(fulfillmentOrder.orderId, id))
    expect(parcels.map((p) => p.status).sort()).toEqual(['fulfilled', 'open'])
    expect(await level(white)).toEqual({ onHand: 4, reserved: 1 })
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, id))
    const body = notes.find((n) => n.body.startsWith('Order edited'))?.body ?? ''
    expect(body).toContain('+ Added 1 × Glasspad (White)')
    expect(body).toContain('Note: Forgot the white one')
  })

  it('refuses a new price on a packed line; more of it is fine', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    const [line] = await owner.select().from(orderLine).where(eq(orderLine.orderId, id))
    await owner
      .update(orderLine)
      .set({ fulfilledQuantity: 1 })
      .where(eq(orderLine.id, line?.id as string))
    await expect(
      withStore(app, storeId, (tx) =>
        previewOrderEdit(
          { storeId, tx },
          edit({ orderId: id, lines: [{ lineId: line?.id, quantity: 2, unitPricePaise: 90000 }] }),
          [],
        ),
      ),
    ).rejects.toMatchObject({ reason: 'fulfilled_line' })
    const p = await withStore(app, storeId, (tx) =>
      previewOrderEdit(
        { storeId, tx },
        edit({ orderId: id, lines: [{ lineId: line?.id, quantity: 3 }] }),
        [],
      ),
    )
    expect(p.after.subtotalPaise).toBe(300000)
  })

  it('adds a custom item: its own title, price and GST, no stock held', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    const r = await withStore(app, storeId, (tx) =>
      editOrder(
        { storeId, tx },
        edit({
          orderId: id,
          custom: [{ title: 'Gift wrap', quantity: 2, unitPricePaise: 5000, taxable: false }],
        }),
        { refund: 'none', requestPayment: false, author: STAFF },
        [gateway()],
      ),
    )
    expect(r.plan.after.totalPaise).toBe(210000)
    const lines = await owner.select().from(orderLine).where(eq(orderLine.orderId, id))
    const wrap = lines.find((l) => l.title === 'Gift wrap')
    expect(wrap).toMatchObject({ quantity: 2, unitPricePaise: 5000, gstRatePercent: 0 })
    expect(wrap?.variantId).not.toBe(black)
    const parcelLines = await owner
      .select()
      .from(fulfillmentOrderLine)
      .where(eq(fulfillmentOrderLine.orderLineId, wrap?.id as string))
    expect(parcelLines.map((l) => l.quantity)).toEqual([2])
    expect(await level(black)).toEqual({ onHand: 10, reserved: 2 })
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, id))
    expect(notes.some((n) => n.body.includes('+ Added 2 × Gift wrap (custom item)'))).toBe(true)
  })

  it('writes a reduced line off with restock off: on hand drops with committed', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    const [line] = await owner.select().from(orderLine).where(eq(orderLine.orderId, id))
    await withStore(app, storeId, (tx) =>
      editOrder(
        { storeId, tx },
        edit({ orderId: id, lines: [{ lineId: line?.id, quantity: 1, restock: false }] }),
        { refund: 'none', requestPayment: false, author: STAFF },
        [gateway()],
      ),
    )
    expect(await level(black)).toEqual({ onHand: 9, reserved: 1 })
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, id))
    expect(notes.some((n) => n.body.includes('2 → 1 (not restocked)'))).toBe(true)
  })

  it('refuses an imported order until it is taken over', async () => {
    const { storeId, black, white } = await seed()
    const id = await imported(storeId, black)
    const input = edit({ orderId: id, add: [{ variantId: white, quantity: 1 }] })
    await expect(
      withStore(app, storeId, (tx) => previewOrderEdit({ storeId, tx }, input, [])),
    ).rejects.toMatchObject({ reason: 'not_editable' })
    await withStore(app, storeId, (tx) => takeOverImportedOrder({ storeId, tx }, id, STAFF))
    const r = await withStore(app, storeId, (tx) =>
      editOrder(
        { storeId, tx },
        input,
        { refund: 'none', requestPayment: false, author: STAFF },
        [],
      ),
    )
    expect(r.settlement).toMatchObject({ kind: 'owed', amountPaise: 50000 })
  })
})

describe('duplicateOrderAsDraft phone', () => {
  it('copies the shipping address phone when the order has no contact phone of its own', async () => {
    const { storeId, black } = await seed()
    const id = await placed(storeId, black)
    await owner.update(order).set({ phone: null }).where(eq(order.id, id))
    const copy = await withStore(app, storeId, (tx) => duplicateOrderAsDraft({ storeId, tx }, id))
    expect((await orderRow(copy?.id as string)).phone).toBe('9777922152')
  })
})
