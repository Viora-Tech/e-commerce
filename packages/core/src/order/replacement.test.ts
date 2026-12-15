/** SOURCE OF TRUTH: replacement order tests — WHAT: marking, changing and removing a replacement link, its combined profit (order #2601 for #1559) and how much of it is old money / WHY: two linked orders must count as one sale, and removing the link must put everything back */
import {
  address,
  createDb,
  customer,
  order,
  orderLine,
  orderReplacement,
  payment,
  product,
  refund,
  returnRequest,
  shipment,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { StoreContext } from '../context'
import { deleteOrder } from './delete-order'
import { orderProfit } from './profit-service'
import { recomputeOrderStatuses } from './recompute'
import {
  markReplacement,
  removeReplacement,
  replacementCandidates,
  replacementView,
  updateReplacement,
} from './replacement'
import { countsAsOrder, newMoney, newMoneyPaise } from './replacement-sql'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})
beforeEach(async () => {
  await resetDb(owner)
})

type Seeded = Awaited<ReturnType<typeof seedStore>>

async function seedStore(slug = 'shop') {
  const [s] = await owner
    .insert(store)
    .values({
      slug,
      name: slug,
      payments: { enabled: ['razorpay', 'manual'] },
      gstRatePercent: 18,
    })
    .returning()
  const storeId = s?.id as string
  const [cu] = await owner
    .insert(customer)
    .values({ storeId, email: 'saket@example.com', name: 'Saket' })
    .returning()
  const [p] = await owner
    .insert(product)
    .values({ storeId, handle: 'mouse', title: 'Mouse', status: 'active' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({ storeId, productId: p?.id as string, title: 'Black', pricePaise: 1_149_900 })
    .returning()
  const [a] = await owner
    .insert(address)
    .values({
      storeId,
      name: 'Saket',
      line1: '1 Road',
      city: 'Patna',
      stateCode: 'BR',
      pincode: '800001',
      phone: '9876543210',
    })
    .returning()
  return {
    storeId,
    customerId: cu?.id as string,
    variantId: v?.id as string,
    addressId: a?.id as string,
  }
}

const inStore = <T>(t: Pick<Seeded, 'storeId'>, fn: (ctx: StoreContext) => Promise<T>) =>
  withStore(app, t.storeId, (tx) => fn({ storeId: t.storeId, tx }))

async function addOrder(
  t: Seeded,
  o: {
    number: number
    placedAt: string
    totalPaise: number
    taxPaise?: number
    costPaise: number | null
    imported?: boolean
    values?: Partial<typeof order.$inferInsert>
  },
) {
  const [row] = await owner
    .insert(order)
    .values({
      storeId: t.storeId,
      number: o.number,
      customerId: t.customerId,
      email: 'saket@example.com',
      shippingAddressId: t.addressId,
      placedAt: new Date(o.placedAt),
      subtotalPaise: o.totalPaise,
      totalPaise: o.totalPaise,
      taxPaise: o.taxPaise ?? 0,
      status: 'open',
      ...(o.imported
        ? {
            importedFrom: 'shopify',
            importMeta: {
              name: `#${o.number}`,
              financialStatus: 'paid',
              fulfillmentStatus: 'fulfilled',
            },
            status: 'completed' as const,
            paymentStatus: 'paid' as const,
            fulfillmentStatus: 'fulfilled' as const,
          }
        : {}),
      ...o.values,
    })
    .returning()
  const id = row?.id as string
  await owner.insert(orderLine).values({
    storeId: t.storeId,
    orderId: id,
    variantId: t.variantId,
    title: `Mouse ${o.number}`,
    quantity: 1,
    unitPricePaise: o.totalPaise,
    gstRatePercent: 18,
    costAtSalePaise: o.costPaise,
  })
  return id
}

const pay = (t: Seeded, orderId: string, provider: string, amountPaise: number) =>
  owner
    .insert(payment)
    .values({
      storeId: t.storeId,
      orderId,
      provider,
      providerRef: `${provider}-${orderId}`,
      amountPaise,
      status: 'captured',
    })
    .returning()

/** #1559 (imported, faulty) and #2601, paid with the store credit given by hand for it. */
async function realCase(t: Seeded) {
  const old = await addOrder(t, {
    number: 1559,
    placedAt: '2026-03-05T16:05:26Z',
    totalPaise: 1_152_000,
    costPaise: 660_854,
    imported: true,
  })
  await pay(t, old, 'shopify', 1_152_000)
  // Goods ₹7,242.75 + courier ₹90 + box ₹15 + insurance ₹10 + message ₹7 = ₹7,364.75.
  const made = await addOrder(t, {
    number: 2601,
    placedAt: '2026-12-14T09:00:00.123Z',
    totalPaise: 1_149_900,
    taxPaise: 175_408,
    costPaise: 724_275,
  })
  await pay(t, made, 'store_credit', 1_149_900)
  await owner.insert(shipment).values({
    storeId: t.storeId,
    orderId: made,
    provider: 'delhivery',
    waybill: 'TEST2601',
    status: 'created',
    courierChargePaise: 9_000,
    packingCostPaise: 1_500,
    insurancePaise: 1_180,
  })
  return { old, made }
}

const none = { itemState: 'waiting' } as const
const BY = 'staff@example.com'

const carried = async (id: string) => {
  const [o] = await owner.select({ v: order.carriedOverPaise }).from(order).where(eq(order.id, id))
  return o?.v
}

describe('the real case: #2601 replaces #1559', () => {
  it('is one sale with one profit, before and after the company’s credit', async () => {
    const t = await seedStore()
    const { old, made } = await realCase(t)
    // Today: a new sale with a false profit.
    const before = await inStore(t, (ctx) => orderProfit(ctx, made))
    expect(before).toMatchObject({ netSalesPaise: 974_492, profitPaise: 974_492 - 736_475 })

    await inStore(t, (ctx) =>
      markReplacement(ctx, { orderId: made, replacesOrderId: old, ...none }, BY),
    )
    expect(await carried(made)).toBe(1_149_900)
    const linked = await inStore(t, (ctx) => replacementView(ctx, old, { withProfit: true }))
    // 9,762.71 − 6,608.54 − 7,364.75
    expect(linked?.profit?.profitPaise).toBe(-421_058)
    expect(linked?.profit?.orders[0]).toMatchObject({
      number: 1559,
      salesPaise: 976_271,
      goodsPaise: 660_854,
      shippingPaise: 0,
      feesPaise: 0,
      gstEstimated: true,
      missing: ['imported_costs'],
    })
    expect(linked?.profit?.orders[1]).toMatchObject({
      number: 2601,
      salesPaise: 0,
      carriedOverPaise: 1_149_900,
      goodsPaise: 724_275,
      shippingPaise: 12_200,
      missing: [],
    })

    await inStore(t, (ctx) =>
      updateReplacement(
        ctx,
        {
          orderId: made,
          supplierCreditPaise: 660_854,
          reason: 'Double click',
          itemState: 'received',
          itemReceivedOn: '2026-12-10',
        },
        BY,
      ),
    )
    const credited = await inStore(t, (ctx) => replacementView(ctx, made, { withProfit: true }))
    expect(credited?.profit?.profitPaise).toBe(239_796)
    expect(credited?.isReplacement).toBe(true)
    expect(credited?.link).toMatchObject({
      source: 'saved',
      reason: 'Double click',
      itemState: 'received',
      itemReceivedOn: '2026-12-10',
    })
    // The replacement's own card and the reports read the same rule.
    const own = await inStore(t, (ctx) => orderProfit(ctx, made))
    expect(own).toMatchObject({
      netSalesPaise: 0,
      supplierCreditPaise: 660_854,
      profitPaise: 660_854 - 736_475,
    })
  })

  it('removing the link puts every figure back', async () => {
    const t = await seedStore()
    const { old, made } = await realCase(t)
    const read = async () =>
      (
        await owner.select().from(order).where(eq(order.storeId, t.storeId)).orderBy(order.number)
      ).map(({ updatedAt: _saved, ...row }) => row)
    const rows = await read()
    const profit = await inStore(t, (ctx) => orderProfit(ctx, made))
    await inStore(t, (ctx) =>
      markReplacement(
        ctx,
        { orderId: made, replacesOrderId: old, supplierCreditPaise: 660_854, ...none },
        BY,
      ),
    )
    await inStore(t, (ctx) => removeReplacement(ctx, made, BY))
    expect(await read()).toEqual(rows)
    expect(await inStore(t, (ctx) => orderProfit(ctx, made))).toEqual(profit)
    expect(await inStore(t, (ctx) => replacementView(ctx, old, { withProfit: true }))).toBeNull()
    expect(await owner.select().from(orderReplacement)).toEqual([])
  })

  it('the shared SQL rule drops the old money and keeps the order out of the count', async () => {
    const t = await seedStore()
    const { old, made } = await realCase(t)
    const read = () =>
      inStore(t, async ({ tx }) => {
        const [r] = await tx
          .select({
            sales: sql<number>`sum(${newMoney(order.totalPaise)})::int`,
            orders: sql<number>`count(*) filter (where ${countsAsOrder})::int`,
          })
          .from(order)
        return r
      })
    expect(await read()).toEqual({ sales: 1_152_000 + 1_149_900, orders: 2 })
    await inStore(t, (ctx) =>
      markReplacement(ctx, { orderId: made, replacesOrderId: old, ...none }, BY),
    )
    expect(await read()).toEqual({ sales: 1_152_000, orders: 1 })
  })
})

describe('how much is the old order’s money', () => {
  const oldAndNew = async (t: Seeded, total: number) => {
    const old = await addOrder(t, {
      number: 10,
      placedAt: '2026-11-01T10:00:00Z',
      totalPaise: 100_000,
      costPaise: 40_000,
    })
    const [p] = await pay(t, old, 'razorpay', 100_000)
    const made = await addOrder(t, {
      number: 20,
      placedAt: '2026-11-20T10:00:00Z',
      totalPaise: total,
      costPaise: 40_000,
    })
    return { old, made, oldPaymentId: p?.id as string }
  }
  const link = (t: Seeded, made: string, old: string) =>
    inStore(t, (ctx) => markReplacement(ctx, { orderId: made, replacesOrderId: old, ...none }, BY))

  it('money the customer paid on top is still a new sale', async () => {
    const t = await seedStore()
    const { old, made } = await oldAndNew(t, 130_000)
    await pay(t, made, 'store_credit', 100_000)
    await pay(t, made, 'razorpay', 30_000)
    await link(t, made, old)
    expect(await carried(made)).toBe(100_000)
    const sale = { totalPaise: 130_000, carriedOverPaise: 100_000 }
    expect(newMoneyPaise(130_000, sale)).toBe(30_000)
  })

  it('credit staff took with “Collect payment” counts the same, also after the link', async () => {
    const t = await seedStore()
    const { old, made } = await oldAndNew(t, 100_000)
    await link(t, made, old)
    expect(await carried(made)).toBe(0)
    await owner.insert(payment).values({
      storeId: t.storeId,
      orderId: made,
      provider: 'manual',
      providerRef: 'by-hand',
      amountPaise: 100_000,
      status: 'captured',
      checkoutSession: { collected: { method: 'store_credit' } },
    })
    await inStore(t, (ctx) => recomputeOrderStatuses(ctx, made))
    expect(await carried(made)).toBe(100_000)
  })

  it('a return settled as store credit already took the old sale down, so the new one counts', async () => {
    const t = await seedStore()
    const { old, made, oldPaymentId } = await oldAndNew(t, 100_000)
    await owner.insert(refund).values({
      storeId: t.storeId,
      orderId: old,
      paymentId: oldPaymentId,
      amountPaise: 100_000,
      status: 'manual',
      method: 'store_credit',
    })
    await pay(t, made, 'store_credit', 100_000)
    await link(t, made, old)
    expect(await carried(made)).toBe(0)
  })

  it('never takes off more than the old order brought in', async () => {
    const t = await seedStore()
    const { old, made } = await oldAndNew(t, 150_000)
    await pay(t, made, 'store_credit', 150_000)
    await link(t, made, old)
    expect(await carried(made)).toBe(100_000)
  })

  it('deleting the old order makes the new one an ordinary order again', async () => {
    const t = await seedStore()
    const { old, made } = await oldAndNew(t, 100_000)
    await pay(t, made, 'store_credit', 100_000)
    await link(t, made, old)
    await owner.update(order).set({ archivedAt: new Date() }).where(eq(order.id, old))
    await inStore(t, (ctx) => deleteOrder(ctx, { orderId: old, confirmNumber: 10 }))
    expect(await carried(made)).toBeNull()
    expect(await owner.select().from(orderReplacement)).toEqual([])
  })
})

describe('what can be linked', () => {
  const three = async (t: Seeded) => {
    const ids: string[] = []
    for (const n of [1, 2, 3]) {
      ids.push(
        await addOrder(t, {
          number: n,
          placedAt: `2026-11-0${n}T10:00:00Z`,
          totalPaise: 1_000,
          costPaise: null,
        }),
      )
    }
    return ids as [string, string, string]
  }
  const mark = (t: Seeded, orderId: string, replacesOrderId: string) =>
    inStore(t, (ctx) => markReplacement(ctx, { orderId, replacesOrderId, ...none }, BY))

  it('refuses itself, a later order, a second link, a replaced order and another store’s', async () => {
    const t = await seedStore()
    const [a, b, c] = await three(t)
    const other = await seedStore('other')
    const foreign = await addOrder(other, {
      number: 1,
      placedAt: '2026-10-01T10:00:00Z',
      totalPaise: 1_000,
      costPaise: null,
    })
    await expect(mark(t, a, a)).rejects.toThrow('cannot replace itself')
    await expect(mark(t, a, b)).rejects.toThrow('was placed after')
    await expect(mark(t, b, foreign)).rejects.toThrow('Order not found')
    await mark(t, b, a)
    await expect(mark(t, b, a)).rejects.toThrow('already replaces #1')
    await expect(mark(t, c, a)).rejects.toThrow('already replaced by #2')
  })

  it('a replacement can be replaced: one chain, seen from every order, and one link removed alone', async () => {
    const t = await seedStore()
    const [a, b, c] = await three(t)
    await mark(t, b, a)
    await mark(t, c, b)
    for (const id of [a, b, c]) {
      const v = await inStore(t, (ctx) => replacementView(ctx, id, { withProfit: false }))
      expect(v?.orders.map((o) => o.number)).toEqual([1, 2, 3])
    }
    await inStore(t, (ctx) => removeReplacement(ctx, b, BY))
    const left = await owner.select().from(orderReplacement)
    expect(left.map((l) => l.orderId)).toEqual([c])
  })

  it('offers the same customer’s earlier orders first, and any by number', async () => {
    const t = await seedStore()
    const [a, b, c] = await three(t)
    const [stranger] = await owner
      .insert(customer)
      .values({ storeId: t.storeId, email: 'other@example.com', name: 'Other' })
      .returning()
    await addOrder(t, {
      number: 15,
      placedAt: '2026-10-01T10:00:00Z',
      totalPaise: 1_000,
      costPaise: null,
      values: { customerId: stranger?.id, email: 'other@example.com' },
    })
    const find = (query?: string) =>
      inStore(t, (ctx) => replacementCandidates(ctx, { orderId: c, query }))
    expect((await find()).map((o) => o.number)).toEqual([2, 1])
    const typed = await find('#1')
    expect(typed.map((o) => [o.number, o.sameCustomer])).toEqual([
      [1, true],
      [15, false],
    ])
    expect(typed[0]?.item).toBe('Mouse 1')
    await mark(t, b, a)
    expect((await find()).map((o) => o.number)).toEqual([2])
  })

  it('an exchange made from a return shows its link at once, and saves it on the first edit', async () => {
    const t = await seedStore()
    const [a, b] = await three(t)
    await owner.insert(returnRequest).values({
      storeId: t.storeId,
      orderId: a,
      number: 1,
      kind: 'return',
      status: 'resolved',
      resolution: 'exchange',
      exchangeOrderId: b,
      receivedAt: new Date('2026-11-05T10:00:00Z'),
    })
    const view = await inStore(t, (ctx) => replacementView(ctx, a, { withProfit: false }))
    expect(view?.link).toMatchObject({ source: 'return', orderId: b, itemState: 'received' })
    expect(await carried(b)).toBeNull()
    await inStore(t, (ctx) =>
      updateReplacement(
        ctx,
        { orderId: b, supplierCreditPaise: 500, itemState: 'not_returning' },
        BY,
      ),
    )
    const saved = await inStore(t, (ctx) => replacementView(ctx, b, { withProfit: false }))
    expect(saved?.link).toMatchObject({ source: 'saved', supplierCreditPaise: 500 })
    expect(await carried(b)).toBe(0)
  })
})
