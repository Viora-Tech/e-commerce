/** SOURCE OF TRUTH: warranty tests — off means nothing changes, when cover ends, the length rules, who can claim, test → repair / replace / send back / decline, and the brand's credit in the two orders' profit */
import {
  collection,
  collectionProduct,
  createDb,
  order,
  orderReplacement,
  outboxEvent,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { asc, eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { placeOrder, seedSwapShop, stockOf, storeRunner } from './aftercare.fixture'
import {
  answerBrandClaim,
  askBrandAgain,
  brandClaimView,
  claimItemCost,
  sendBrandClaim,
  waitingBrandClaims,
} from './brand-claim'
import { settleFee } from './exchange'
import { listReturns, returnCounts } from './list'
import { defaultReturnPolicy, warrantyEndsAt, warrantyFor } from './policy'
import { sendNewItem } from './replacement-order'
import { approveReturn, getReturn, receiveReturn, rejectReturn } from './service'
import {
  claimsWithSerial,
  repairItem,
  requestWarranty,
  saveTestResult,
  sendItemBack,
  warrantyState,
} from './warranty'
import {
  deleteWarrantyRule,
  listWarrantyRules,
  saveWarrantyRule,
  storeBrands,
} from './warranty-rules'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const inStore = storeRunner(app)
const ON = { warranty: { enabled: true } }
const DAY = 86_400_000

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

type Shop = Awaited<ReturnType<typeof seedSwapShop>>
const claim = (s: Shop, over: Partial<Parameters<typeof requestWarranty>[1]> = {}) =>
  inStore(s.storeId, (ctx) =>
    requestWarranty(ctx, {
      orderId: s.orderId,
      orderLineId: s.lineId,
      problem: 'not_on',
      requestedBy: 'customer',
      customerId: s.customerId,
      ...over,
    }),
  )
/** A claim whose item reached the shop and was tested. */
async function tested(s: Shop, result: 'fault' | 'no_fault' | 'not_covered' = 'fault') {
  const r = await claim(s)
  await inStore(s.storeId, async (ctx) => {
    await approveReturn(ctx, r.id)
    await receiveReturn(ctx, r.id, { condition: 'damaged', restock: false })
    await saveTestResult(ctx, r.id, { result, note: 'Left click dead' })
  })
  return r
}

describe('an item staff already hold', () => {
  const here = { alreadyBack: { condition: 'damaged' as const, by: 'staff@shop.in' } }

  it('opens as received with no stock change, and tells the customer once', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const line = await inStore(s.storeId, (ctx) => warrantyState(ctx, s.orderId))
    const variantId = line?.lines[0]?.variantId as string
    const before = await stockOf(owner, variantId)
    const r = await claim(s, { requestedBy: 'merchant', customerId: undefined, ...here })
    expect(r).toMatchObject({ status: 'received', condition: 'damaged', restockedAt: null })
    expect(await stockOf(owner, variantId)).toEqual(before)
    const events = await owner
      .select({ type: outboxEvent.type, payload: outboxEvent.payload })
      .from(outboxEvent)
      .where(eq(outboxEvent.storeId, s.storeId))
      .orderBy(asc(outboxEvent.id))
    const mine = events.filter((e) => e.type.startsWith('return.'))
    expect(
      mine
        .filter((e) => (e.payload as { notifyCustomer?: boolean }).notifyCustomer !== false)
        .map((e) => e.type),
    ).toEqual(['return.received'])
    // It is ready to test straight away.
    await inStore(s.storeId, (ctx) => saveTestResult(ctx, r.id, { result: 'fault' }))
  })

  it('never lets a customer say the shop has it', async () => {
    const s = await seedSwapShop(owner, app, ON)
    expect((await claim(s, here)).status).toBe('requested')
  })
})

describe('how long cover lasts', () => {
  const tz = 'Asia/Kolkata'
  const end = (from: string, term: NonNullable<Parameters<typeof warrantyEndsAt>[1]>) =>
    warrantyEndsAt(new Date(from), term, tz)?.toISOString()

  it('ends at the close of the same day, months later, in the shop’s time', () => {
    expect(end('2026-01-15T10:00:00Z', { length: 12, unit: 'months' })).toBe(
      '2027-01-15T18:29:59.999Z',
    )
    // 23:30 UTC on the 14th is already the 15th in India.
    expect(end('2026-01-14T23:30:00Z', { length: 12, unit: 'months' })).toBe(
      '2027-01-15T18:29:59.999Z',
    )
  })

  it('a month without that day ends on its last day; a leap day too', () => {
    expect(end('2026-01-31T06:00:00Z', { length: 1, unit: 'months' })).toContain('2026-02-28')
    expect(end('2028-02-29T06:00:00Z', { length: 1, unit: 'years' })).toContain('2029-02-28')
  })

  it('no term is no warranty, and a product beats its brand', () => {
    const rules = { ...defaultReturnPolicy.warranty, enabled: true }
    const list = [
      {
        kind: 'brand' as const,
        brand: 'Artisan',
        productId: null,
        length: 24,
        unit: 'months' as const,
        askSerial: true,
      },
      {
        kind: 'product' as const,
        brand: null,
        productId: 'p1',
        length: null,
        unit: null,
        askSerial: false,
      },
    ]
    expect(warrantyFor(rules, list, { productId: 'p1', brand: 'Artisan' })).toMatchObject({
      term: null,
      from: 'product',
    })
    expect(warrantyFor(rules, list, { productId: 'p2', brand: 'artisan' })).toMatchObject({
      term: { length: 24, unit: 'months' },
      from: 'brand',
    })
    expect(warrantyFor(rules, list, { productId: 'p2', brand: null })).toMatchObject({
      term: { length: 12, unit: 'months' },
      from: 'usual',
    })
  })
})

describe('who can claim', () => {
  it('is off by default', async () => {
    const s = await seedSwapShop(owner, app)
    expect((await inStore(s.storeId, (ctx) => warrantyState(ctx, s.orderId)))?.open).toBe(false)
    await expect(claim(s)).rejects.toThrow('does not take warranty claims online')
    await expect(claim(s, { requestedBy: 'merchant' })).rejects.toThrow('Turn on warranty claims')
  })

  it('works long after the return days, and stops the day after cover ends', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const at = (days: number) =>
      inStore(s.storeId, (ctx) => warrantyState(ctx, s.orderId, new Date(Date.now() + days * DAY)))
    expect((await at(300))?.open).toBe(true)
    expect((await at(367))?.open).toBe(false)
    await expect(claim(s, { now: new Date(Date.now() + 400 * DAY) })).rejects.toThrow(
      'No item on this order is under warranty',
    )
    // Staff may still take it.
    const r = await claim(s, {
      requestedBy: 'merchant',
      now: new Date(Date.now() + 400 * DAY),
    })
    expect(r).toMatchObject({ kind: 'warranty', requestedBy: 'merchant' })
  })

  it('counts from the order day when the delivery day is not known, and says so', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const placedAt = new Date(Date.now() - 400 * DAY)
    const old = await placeOrder(owner, s, {
      deliveredAt: null,
      placedAt,
      importedFrom: 'shopify',
      importMeta: { deliveryStatuses: ['delivered'] } as never,
    })
    const state = await inStore(s.storeId, (ctx) => warrantyState(ctx, old.orderId))
    expect(state).toMatchObject({ startFrom: 'ordered', startsAt: placedAt, open: false })
  })

  it('refuses another customer, another store and a second claim on the same item', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const other = await seedSwapShop(owner, app, ON)
    await expect(claim(s, { customerId: other.customerId })).rejects.toThrow('Order not found')
    await expect(
      inStore(other.storeId, (ctx) =>
        requestWarranty(ctx, {
          orderId: s.orderId,
          orderLineId: s.lineId,
          problem: 'other',
          requestedBy: 'merchant',
        }),
      ),
    ).rejects.toThrow('Order not found')
    await claim(s)
    await expect(claim(s)).rejects.toThrow()
  })

  it('follows the shop’s own lengths', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const rule = {
      kind: 'brand' as const,
      brand: 'Artisan',
      length: null,
      unit: null,
      askSerial: false,
    }
    const saved = await inStore(s.storeId, (ctx) => saveWarrantyRule(ctx, rule))
    expect((await inStore(s.storeId, (ctx) => warrantyState(ctx, s.orderId)))?.open).toBe(false)
    await expect(inStore(s.storeId, (ctx) => saveWarrantyRule(ctx, rule))).rejects.toThrow(
      'already has a rule',
    )
    expect(await inStore(s.storeId, storeBrands)).toEqual(['Artisan'])
    expect(await inStore(s.storeId, listWarrantyRules)).toMatchObject([{ productCount: 1 }])
    const [c] = await owner
      .insert(collection)
      .values({ storeId: s.storeId, handle: 'pads', title: 'Pads' })
      .returning({ id: collection.id })
    await owner
      .insert(collectionProduct)
      .values({ storeId: s.storeId, collectionId: c?.id as string, productId: s.productId })
    await inStore(s.storeId, (ctx) =>
      saveWarrantyRule(ctx, { ...rule, kind: 'collection', brand: null, collectionId: c?.id }),
    )
    await inStore(s.storeId, (ctx) =>
      saveWarrantyRule(ctx, { ...rule, kind: 'product', brand: null, productId: s.productId }),
    )
    expect(
      (await inStore(s.storeId, listWarrantyRules)).map((r) => [r.kind, r.productCount]),
    ).toEqual([
      ['brand', 1],
      ['collection', 1],
      ['product', null],
    ])
    const other = await seedSwapShop(owner, app, ON)
    expect(await inStore(other.storeId, listWarrantyRules)).toHaveLength(0)
    expect(await inStore(other.storeId, (ctx) => deleteWarrantyRule(ctx, saved.id))).toBe(false)
  })
})

describe('after the test', () => {
  it('needs the item back and a test result before anything goes out', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const r = await claim(s)
    await inStore(s.storeId, (ctx) => approveReturn(ctx, r.id))
    await expect(
      inStore(s.storeId, (ctx) => saveTestResult(ctx, r.id, { result: 'fault' })),
    ).rejects.toThrow('received first')
    await inStore(s.storeId, (ctx) =>
      receiveReturn(ctx, r.id, { condition: 'damaged', restock: false }),
    )
    await expect(inStore(s.storeId, (ctx) => sendNewItem(ctx, r.id, 'staff'))).rejects.toThrow(
      'Save the test result first',
    )
  })

  it('replaces with the same item, free, linked to the old order; the old order stays delivered', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const r = await tested(s)
    const sent = await inStore(s.storeId, (ctx) => sendNewItem(ctx, r.id, 'staff'))
    const [made] = await owner.select().from(order).where(eq(order.id, sent.orderId))
    expect(made).toMatchObject({ totalPaise: 0, carriedOverPaise: 0 })
    expect(await stockOf(owner, s.variants.L)).toEqual({ onHand: 5, reserved: 1 })
    const [old] = await owner.select().from(order).where(eq(order.id, s.orderId))
    expect(old?.fulfillmentStatus).not.toBe('returned')
    // The replacement keeps the first order's cover.
    await owner
      .update(order)
      .set({ deliveredAt: new Date(Date.now() + 200 * DAY) })
      .where(eq(order.id, sent.orderId))
    const [a, b] = await inStore(s.storeId, async (ctx) => [
      await warrantyState(ctx, s.orderId),
      await warrantyState(ctx, sent.orderId),
    ])
    expect(b?.lines[0]?.endsAt).toEqual(a?.lines[0]?.endsAt)
  })

  it('a paid repair goes back only after it is paid', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const r = await tested(s, 'not_covered')
    await inStore(s.storeId, (ctx) => repairItem(ctx, r.id, 50000))
    const list = await inStore(s.storeId, (ctx) => listReturns(ctx, { kind: 'warranty' }))
    expect(list.items[0]?.waitingFor).toBe('payment')
    const back = () =>
      inStore(s.storeId, (ctx) => sendItemBack(ctx, r.id, { courier: 'Delhivery', waybill: 'W1' }))
    await expect(back()).rejects.toThrow('has not paid')
    await inStore(s.storeId, (ctx) => settleFee(ctx, r.id, 'paid'))
    expect(await back()).toMatchObject({ status: 'resolved', resolution: 'repair' })
    await expect(back()).rejects.toThrow()
    // Back with the customer, so it can be claimed again.
    const state = await inStore(s.storeId, (ctx) => warrantyState(ctx, s.orderId))
    expect(state?.lines[0]?.claimable).toBe(1)
  })

  it('can be declined after the test, and the item is sent back', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const r = await tested(s, 'not_covered')
    await inStore(s.storeId, (ctx) => rejectReturn(ctx, r.id, 'Water damage'))
    const row = await inStore(s.storeId, (ctx) => sendItemBack(ctx, r.id, {}))
    expect(row).toMatchObject({ status: 'rejected', resolution: null })
    expect(row?.sentBackAt).toBeInstanceOf(Date)
  })

  it('finds a serial number used before', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const second = { ...s, ...(await placeOrder(owner, s)) }
    const first = await claim(s, { serialNumber: 'AB-12 ' })
    const r = await claim(second, { serialNumber: 'ab-12' })
    const used = await inStore(s.storeId, (ctx) => claimsWithSerial(ctx, r))
    expect(used.map((u) => u.id)).toEqual([first.id])
  })
})

describe('the claim to the brand', () => {
  it('waits, is answered, and an approved credit joins the two orders’ profit', async () => {
    const s = await seedSwapShop(owner, app, ON)
    const r = await tested(s)
    expect(await inStore(s.storeId, (ctx) => claimItemCost(ctx, r.id))).toBe(60000)
    await inStore(s.storeId, (ctx) =>
      sendBrandClaim(ctx, { id: r.id, brand: 'Artisan', askedPaise: 60000 }),
    )
    expect(await inStore(s.storeId, waitingBrandClaims)).toHaveLength(1)
    const sent = await inStore(s.storeId, (ctx) => sendNewItem(ctx, r.id, 'staff'))
    const credit = async () =>
      (
        await owner
          .select()
          .from(orderReplacement)
          .where(eq(orderReplacement.orderId, sent.orderId))
      )[0]?.supplierCreditPaise
    expect(await credit()).toBeNull()
    await inStore(s.storeId, (ctx) =>
      answerBrandClaim(
        ctx,
        { id: r.id, approved: true, creditPaise: 50000, creditMethod: 'next_purchase_order' },
        'staff',
      ),
    )
    expect(await credit()).toBe(50000)
    const row = await inStore(s.storeId, (ctx) => getReturn(ctx, r.id))
    const view = await inStore(s.storeId, (ctx) => brandClaimView(ctx, row as never))
    expect(view?.profitOrders).toHaveLength(2)
    await inStore(s.storeId, (ctx) => askBrandAgain(ctx, r.id, 'staff'))
    expect(await credit()).toBeNull()
    expect((await inStore(s.storeId, returnCounts)).warranty).toBe(1)
  })
})
