/** SOURCE OF TRUTH: delivery challan numbers and rules — WHAT: which orders get one, one live challan per order, consecutive numbers of their own, a cancel that keeps its number, and that nothing else changes / WHY: a retry must never use a second number, and a challan is no invoice */
import { addRegistration } from '@commerce/core/gst-registration-service'
import { gstinCheckChar } from '@commerce/core/gstin'
import {
  address,
  createDb,
  inventoryLevel,
  order,
  orderLine,
  orderReplacement,
  product,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { ChallanSnapshotSchema } from '@commerce/invoices'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { cancelChallan, challanPlan, challansForOrder, makeChallan } from '../src/challan'
import { CHALLAN_REFUSALS } from '../src/challan-rules'
import { CHALLAN_OK, gstOrderStates } from '../src/order-states'
import { enqueueOrder, issueDrafts } from '../src/queue'
import { deliveryChallan, invoice, invoiceSequence } from '../src/schema'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const gstinOf = (state: string) => {
  const body = `${state}AAPFU0939F1Z`
  return `${body}${gstinCheckChar(body)}`
}
const NOW = new Date('2026-12-19T06:00:00Z')

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const inStore = <T>(sid: string, fn: Parameters<typeof withStore<T>>[2]) => withStore(app, sid, fn)

async function shop(slug = 'waimers') {
  const [s] = await owner
    .insert(store)
    .values({
      slug,
      name: 'Waimers',
      address: { line1: '14 Sector 29', city: 'Gurugram', state: 'HR', pincode: '122001' },
    })
    .returning()
  return s?.id as string
}

/** A free order of one mouse (list price ₹1,180 with 18% GST), sent to Mumbai. */
async function seed(sid: string, n: number, over: Partial<typeof order.$inferInsert> = {}) {
  const [p] = await owner
    .insert(product)
    .values({ storeId: sid, handle: `mouse-${n}`, title: 'Mouse' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({
      storeId: sid,
      productId: p?.id as string,
      title: 'Black',
      sku: `M-${n}`,
      hsCode: '84716060',
      pricePaise: 118_000,
    })
    .returning()
  const [a] = await owner
    .insert(address)
    .values({
      storeId: sid,
      name: 'Aarav Mehta',
      line1: 'Carter Road',
      city: 'Mumbai',
      stateCode: 'MH',
      pincode: '400050',
      country: 'IN',
      phone: '9820012345',
    })
    .returning()
  const [o] = await owner
    .insert(order)
    .values({
      storeId: sid,
      number: n,
      status: 'open',
      paymentStatus: 'paid',
      shippingAddressId: a?.id,
      subtotalPaise: 0,
      totalPaise: 0,
      ...over,
    })
    .returning()
  const orderId = o?.id as string
  await owner.insert(orderLine).values({
    storeId: sid,
    orderId,
    variantId: v?.id as string,
    title: 'Mouse',
    quantity: 1,
    unitPricePaise: over.totalPaise ?? 0,
    gstRatePercent: 18,
  })
  return orderId
}

const make = (sid: string, orderId: string, at = NOW) =>
  inStore(sid, (tx) =>
    makeChallan(tx, sid, {
      orderId,
      reason: 'Free replacement',
      valuePaise: 100_000,
      by: 'a@b.c',
      at,
    }),
  )
const offered = async (sid: string, orderId: string) => {
  const states = await inStore(sid, (tx) => gstOrderStates({ tx, storeId: sid }, [orderId]))
  return (states[orderId] ?? []).includes(CHALLAN_OK)
}

describe('making a challan', () => {
  it('starts from the list price before GST and freezes what it prints', async () => {
    const sid = await shop()
    const id = await seed(sid, 1)
    const plan = await inStore(sid, (tx) => challanPlan(tx, sid, id))
    expect(plan).toEqual({
      suggestedValuePaise: 100_000,
      missingHsn: [],
      exchange: false,
      inInvoiceQueue: false,
    })
    const { row, created } = await make(sid, id)
    expect(created).toBe(true)
    expect(row).toMatchObject({ number: 'DC/26-27/0001', fyStartYear: 2026, status: 'issued' })
    const doc = ChallanSnapshotSchema.parse(row.snapshot)
    expect(doc.lines).toMatchObject([
      {
        description: 'Mouse',
        hsn: '8471',
        quantity: 1,
        taxablePaise: 100_000,
        igstPaise: 0,
      },
    ])
    expect(doc.placeOfSupply?.gstCode).toBe('27')
    expect(doc.buyer.name).toBe('Aarav Mehta')
  })

  it('two clicks and five at once use one number; the next order gets the next one', async () => {
    const sid = await shop()
    const id = await seed(sid, 1)
    const all = await Promise.all(Array.from({ length: 5 }, () => make(sid, id)))
    expect(new Set(all.map((r) => r.row.number))).toEqual(new Set(['DC/26-27/0001']))
    expect(all.filter((r) => r.created)).toHaveLength(1)
    const ids = [await seed(sid, 2), await seed(sid, 3), await seed(sid, 4)]
    const next = await Promise.all(ids.map((o) => make(sid, o)))
    expect(next.map((r) => r.row.number).sort()).toEqual([
      'DC/26-27/0002',
      'DC/26-27/0003',
      'DC/26-27/0004',
    ])
  })

  it('a cancelled one keeps its number; a new one takes the next; April starts again', async () => {
    const sid = await shop()
    const id = await seed(sid, 1)
    const first = await make(sid, id)
    expect(await offered(sid, id)).toBe(false)
    const gone = await inStore(sid, (tx) => cancelChallan(tx, first.row.id, 'a@b.c'))
    expect(gone).toMatchObject({ status: 'cancelled', number: 'DC/26-27/0001' })
    expect(await offered(sid, id)).toBe(true)
    expect((await make(sid, id)).row.number).toBe('DC/26-27/0002')
    const list = await inStore(sid, (tx) => challansForOrder(tx, id))
    expect(list.map((c) => [c.number, c.status])).toEqual([
      ['DC/26-27/0001', 'cancelled'],
      ['DC/26-27/0002', 'issued'],
    ])
    const april = await make(sid, await seed(sid, 2), new Date('2027-04-01T06:00:00Z'))
    expect(april.row.number).toBe('DC/27-28/0001')
  })

  it('changes no order, stock or invoice row, and its counter is not an invoice series', async () => {
    const sid = await shop()
    const id = await seed(sid, 1)
    const read = async () => ({
      orders: await owner.select().from(order),
      stock: await owner.select().from(inventoryLevel),
      invoices: await owner.select().from(invoice),
    })
    const before = await read()
    await make(sid, id)
    expect(await read()).toEqual(before)
    expect(await owner.select().from(invoiceSequence)).toMatchObject([
      { kind: 'delivery_challan', seriesId: 'delivery_challan', next: 2 },
    ])
    // The first invoice afterwards is still number 1 of its own series.
    const paid = await seed(sid, 2, { totalPaise: 118_000, paymentMethod: 'razorpay' })
    const number = await inStore(sid, async (tx) => {
      const q = await enqueueOrder(tx, sid, paid, 'manual', NOW)
      const [plan] = await issueDrafts(tx, sid, [{ id: q?.row.id as string, invoiceDate: NOW }], {
        commit: true,
        now: NOW,
      })
      return plan?.number
    })
    expect(number).toBe('INV/26-27/0001')
  })
})

describe('which orders get one: the menu and the server agree', () => {
  it.each([
    ['paid', { totalPaise: 118_000 }],
    ['test', { isTest: true }],
    ['not_open', { status: 'cancelled' as const }],
    ['not_open', { status: 'draft' as const }],
    ['not_india', { shippingAddressId: null }],
  ] as const)('refused: %s', async (why, over) => {
    const sid = await shop()
    const id = await seed(sid, 1, over)
    expect(await offered(sid, id)).toBe(false)
    await expect(make(sid, id)).rejects.toThrow(CHALLAN_REFUSALS[why])
    expect(await owner.select().from(deliveryChallan)).toEqual([])
    expect(await owner.select().from(invoiceSequence)).toEqual([])
  })

  it("a replacement paid only with the old order's money counts as free", async () => {
    const sid = await shop()
    const old = await seed(sid, 1, { totalPaise: 118_000 })
    const part = await seed(sid, 2, { totalPaise: 118_000, carriedOverPaise: 100_000 })
    const full = await seed(sid, 3, { totalPaise: 118_000, carriedOverPaise: 118_000 })
    await owner.insert(orderReplacement).values({
      storeId: sid,
      orderId: full,
      replacesOrderId: old,
      itemState: 'waiting',
      createdBy: 'a@b.c',
    })
    expect(await offered(sid, part)).toBe(false)
    expect(await offered(sid, full)).toBe(true)
    expect((await make(sid, full)).created).toBe(true)
  })

  it('an order that already has a GST invoice goes with that', async () => {
    const sid = await shop()
    const id = await seed(sid, 1)
    await owner.insert(invoice).values({
      storeId: sid,
      orderId: id,
      kind: 'tax_invoice',
      status: 'issued',
      number: 'INV/26-27/0009',
      fyStartYear: 2026,
      snapshot: {},
      buyerName: 'Aarav Mehta',
      taxablePaise: 1,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      totalPaise: 1,
    })
    expect(await offered(sid, id)).toBe(false)
    await expect(make(sid, id)).rejects.toThrow(CHALLAN_REFUSALS.invoiced)
  })

  it('another store cannot make or see one for this order', async () => {
    const mine = await shop()
    const other = await shop('other')
    const id = await seed(mine, 1)
    const { row } = await make(mine, id)
    await expect(make(other, id)).rejects.toThrow('Order not found')
    expect(await inStore(other, (tx) => challansForOrder(tx, id))).toEqual([])
    await expect(inStore(other, (tx) => cancelChallan(tx, row.id, null))).rejects.toThrow(
      'not found',
    )
  })
})

it('each GST number counts its own challans, and prints as the sender', async () => {
  const sid = await shop()
  const add = (gstin: string) => inStore(sid, (tx) => addRegistration(tx, sid, { gstin }))
  const hr = await add(gstinOf('06'))
  const mh = await add(gstinOf('27'))
  const a = await make(sid, await seed(sid, 1, { gstRegistrationId: hr.id }))
  const b = await make(sid, await seed(sid, 2, { gstRegistrationId: mh.id }))
  expect([a.row.number, b.row.number]).toEqual(['DC/26-27/0001', 'DC/26-27/0001'])
  const doc = ChallanSnapshotSchema.parse(b.row.snapshot)
  expect(doc.seller.gstin).toBe(gstinOf('27'))
  // Maharashtra to Mumbai: no inter-State movement, so no place of supply.
  expect(doc.placeOfSupply).toBeNull()
  expect(
    await owner.select().from(deliveryChallan).where(eq(deliveryChallan.storeId, sid)),
  ).toHaveLength(2)
})
