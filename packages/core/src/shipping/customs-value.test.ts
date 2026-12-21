/** SOURCE OF TRUTH: tests for the customs value of a parcel going abroad — WHAT: order #2575's figures, free delivery, a big discount, split parcels, uneven quantities, an issued invoice, a free replacement / WHY: the value declared for an export is the goods lines of its GST invoice, exact to the paisa (owner, 21 Dec 2026) */
import {
  address,
  createDb,
  fulfillmentOrder,
  fulfillmentOrderLine,
  order,
  orderLine,
  payment,
  product,
  shipment,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { type CreateShipmentInput, customsLines, FakeShippingProvider } from '@commerce/shipping'
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { ensureFulfillmentOrders } from '../order/fulfillment-orders'
import { createShipmentForOrder } from './shipments'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

type Line = { price: number; quantity: number }
type Money = { shippingPaise: number; discountPaise: number; country?: string; placedAt?: string }
/** #2575: a ₹11,499 mouse, ₹100 off, ₹3,381 delivery: ₹14,780 at India prices. */
const M2575: Money = { shippingPaise: 3_38_100, discountPaise: 10_000 }

async function seed(lines: Line[], money: Money) {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'W' }).returning()
  const storeId = s?.id as string
  const [a] = await owner
    .insert(address)
    .values({
      storeId,
      name: 'Sam Jones',
      line1: '1 High St',
      city: 'London',
      stateCode: 'LND',
      pincode: 'E1 6AN',
      country: money.country ?? 'GB',
      phone: '+447700900000',
    })
    .returning()
  const subtotalPaise = lines.reduce((n, l) => n + l.price * l.quantity, 0)
  const totalPaise = subtotalPaise + money.shippingPaise - money.discountPaise
  const [o] = await owner
    .insert(order)
    .values({
      storeId,
      number: 2575,
      status: 'open',
      paymentStatus: 'paid',
      paymentMethod: 'razorpay',
      subtotalPaise,
      shippingPaise: money.shippingPaise,
      discountPaise: money.discountPaise,
      totalPaise,
      // Before 22 Dec 2026: from then on the invoice is in the customer's currency.
      placedAt: new Date(money.placedAt ?? '2026-12-10T06:00:00Z'),
      shippingAddressId: a?.id,
    })
    .returning()
  const orderId = o?.id as string
  const [p] = await owner
    .insert(product)
    .values({ storeId, handle: 'p', title: 'P', status: 'active' })
    .returning()
  const lineIds: string[] = []
  for (const l of lines) {
    const [v] = await owner
      .insert(variant)
      .values({ storeId, productId: p?.id as string, title: 'Default', pricePaise: l.price })
      .returning()
    const [row] = await owner
      .insert(orderLine)
      .values({
        storeId,
        orderId,
        variantId: v?.id as string,
        title: `Item ${lineIds.length}`,
        variantTitle: 'Default',
        quantity: l.quantity,
        unitPricePaise: l.price,
        gstRatePercent: 18,
        hsCode: '84716060',
      })
      .returning()
    lineIds.push(row?.id as string)
  }
  return { storeId, orderId, totalPaise, lineIds }
}
type At = Awaited<ReturnType<typeof seed>>

/** Paid in pounds; `settled` is what the gateway credited before its fee. */
const paidInPounds = (at: At, settled: number | null) =>
  owner.insert(payment).values({
    storeId: at.storeId,
    orderId: at.orderId,
    provider: 'razorpay',
    providerRef: 'pay_1',
    status: 'captured',
    amountPaise: at.totalPaise,
    currency: 'GBP',
    amountMinor: 12_299,
    settledBasePaise: settled,
  })

/** Books and returns what the courier was told: the value of each customs line, and the rest. */
async function declared(at: At, fulfillmentOrderId?: string) {
  let sent: CreateShipmentInput | undefined
  const fake = Object.assign(new FakeShippingProvider(), {
    createShipment: async (input: CreateShipmentInput) => {
      sent = input
      return { waybill: `F-${fulfillmentOrderId ?? 'all'}`, providerRef: 'F' }
    },
  })
  await withStore(app, at.storeId, (tx) =>
    createShipmentForOrder(
      { storeId: at.storeId, tx },
      fake,
      at.orderId,
      fulfillmentOrderId ? { fulfillmentOrderId } : {},
    ),
  )
  if (!sent) throw new Error('nothing was sent')
  const customs = customsLines(sent)
  if (!customs.ok) throw new Error('no HS code')
  const byTitle = new Map<string, number>()
  for (const l of customs.lines) {
    byTitle.set(l.title, (byTitle.get(l.title) ?? 0) + l.quantity * l.unitPricePaise)
  }
  return { lines: [...byTitle.entries()].sort().map(([, v]) => v), sent }
}

/** An issued tax invoice with these goods lines, as the GST app stores it. */
const issue = (at: At, goods: Array<{ id: string; quantity: number; paise: number }>) =>
  owner.execute(sql`
    insert into invoice (id, store_id, order_id, kind, number, status, snapshot,
      buyer_name, place_of_supply, taxable_paise, cgst_paise, sgst_paise, igst_paise, total_paise)
    values (gen_random_uuid(), ${at.storeId}, ${at.orderId}, 'tax_invoice', 'EXP/26-27/0001', 'issued',
      ${JSON.stringify({
        lines: [
          ...goods.map((g) => ({
            orderLineId: g.id,
            quantity: g.quantity,
            totalPaise: g.paise,
            charge: false,
          })),
          { quantity: 1, totalPaise: 5, charge: true },
        ],
      })}::jsonb, 'Sam', '96', 0, 0, 0, 0, 0)`)

it('order #2575: declares the ₹11,499 mouse, not delivery, the discount or the gateway fee', async () => {
  const at = await seed([{ price: 11_49_900, quantity: 1 }], M2575)
  await paidInPounds(at, 14_44_541)
  const { lines, sent } = await declared(at)
  expect(lines).toEqual([11_49_900])
  // Insurance is still priced on what it always was.
  expect(sent.valuePaise).toBe(14_78_000)
  const [row] = await owner.select().from(shipment)
  expect(row?.declaredValuePaise).toBe(14_78_000)
})

it('declares the same while the gateway has not said what it credited', async () => {
  const at = await seed([{ price: 11_49_900, quantity: 1 }], M2575)
  await paidInPounds(at, null)
  expect((await declared(at)).lines).toEqual([11_49_900])
})

it('an order from 22 Dec 2026 declares the pound price on its invoice, at that invoice’s rate', async () => {
  const at = await seed([{ price: 11_49_900, quantity: 1 }], {
    ...M2575,
    placedAt: '2026-12-22T00:00:00+05:30',
  })
  await owner.update(order).set({
    presentmentCurrency: 'GBP',
    presentmentTotalMinor: 12_299,
    presentmentShippingMinor: 2_812,
    presentmentDiscountMinor: 83,
  })
  await owner.update(orderLine).set({ presentmentUnitPriceMinor: 9_570 })
  await paidInPounds(at, 14_44_541)
  // £95.70 less £0.83 is £94.87, of £122.99 that came in as ₹14,445.41.
  expect((await declared(at)).lines).toEqual([Math.round((9_487 * 14_44_541) / 12_299)])
})

it('an order from 22 Dec 2026 part paid in rupees keeps the rupee price', async () => {
  const at = await seed([{ price: 11_49_900, quantity: 1 }], {
    ...M2575,
    placedAt: '2026-12-22T06:00:00Z',
  })
  // Part by store credit: the invoice stays in rupees, and so does this.
  await paidInPounds(at, 14_00_000)
  await owner.update(payment).set({ amountPaise: at.totalPaise - 1_000 })
  await owner.insert(payment).values({
    storeId: at.storeId,
    orderId: at.orderId,
    provider: 'store_credit',
    providerRef: 'sc_1',
    status: 'captured',
    amountPaise: 1_000,
  })
  expect((await declared(at)).lines).toEqual([11_49_900])
})

it('shares what came in over the goods when delivery was free', async () => {
  const goods = [
    { price: 50_000, quantity: 1 },
    { price: 33_333, quantity: 3 },
  ]
  const at = await seed(goods, { shippingPaise: 0, discountPaise: 0 })
  await paidInPounds(at, 1_40_001)
  const { lines } = await declared(at)
  expect(lines.reduce((a, b) => a + b, 0)).toBe(1_40_001)
  expect(lines[0]).toBe(Math.round((50_000 * 1_40_001) / 1_49_999))
})

it('declares less than the list price after a discount bigger than delivery', async () => {
  const at = await seed([{ price: 11_49_900, quantity: 1 }], {
    shippingPaise: 50_000,
    discountPaise: 3_00_000,
  })
  await paidInPounds(at, 8_80_001)
  expect((await declared(at)).lines).toEqual([8_80_001])
})

it('paid in rupees: the goods after the discount, as the invoice prints them', async () => {
  const at = await seed([{ price: 33_333, quantity: 3 }], {
    shippingPaise: 20_000,
    discountPaise: 10_000,
  })
  expect((await declared(at)).lines).toEqual([89_999])
})

it('follows the issued invoice, line by line', async () => {
  const at = await seed(
    [
      { price: 11_49_900, quantity: 1 },
      { price: 10_000, quantity: 3 },
    ],
    M2575,
  )
  await paidInPounds(at, 14_44_541)
  const [mouse, pad] = at.lineIds as [string, string]
  await issue(at, [
    { id: mouse, quantity: 1, paise: 11_10_001 },
    { id: pad, quantity: 3, paise: 25_000 },
  ])
  const { lines, sent } = await declared(at)
  expect(lines).toEqual([11_10_001, 25_000])
  expect(sent.invoiceNumber).toBe('EXP/26-27/0001')
})

it.each([
  ['invoiced in rupees', '2026-12-10T06:00:00Z'],
  ['invoiced in pounds', '2026-12-22T06:00:00Z'],
])(
  'split parcels declare their own goods, and together what came in for them: %s',
  async (_n, placedAt) => {
    const at = await seed([{ price: 33_333, quantity: 3 }], {
      shippingPaise: 0,
      discountPaise: 0,
      placedAt,
    })
    await paidInPounds(at, 90_001)
    await withStore(app, at.storeId, (tx) =>
      ensureFulfillmentOrders({ storeId: at.storeId, tx }, at.orderId),
    )
    const [first] = await owner.select().from(fulfillmentOrder)
    const [line] = await owner.select().from(fulfillmentOrderLine)
    if (!first || !line) throw new Error('no parcel')
    const { id: _, ...parcel } = first
    const [second] = await owner
      .insert(fulfillmentOrder)
      .values({ ...parcel, position: 2 })
      .returning()
    await owner.update(fulfillmentOrderLine).set({ quantity: 1 })
    const { id: __, ...rest } = line
    await owner
      .insert(fulfillmentOrderLine)
      .values({ ...rest, quantity: 2, fulfillmentOrderId: second?.id as string })
    const a = (await declared(at, first.id)).lines
    const b = (await declared(at, second?.id as string)).lines
    expect([...a, ...b].reduce((n, v) => n + v, 0)).toBe(90_001)
    expect(Math.abs((b[0] ?? 0) - 2 * (a[0] ?? 0))).toBeLessThanOrEqual(2)
  },
)

it('a free replacement keeps its price: customs wants a real value', async () => {
  const at = await seed([{ price: 5_00_000, quantity: 1 }], {
    shippingPaise: 0,
    discountPaise: 5_00_000,
  })
  expect((await declared(at)).lines).toEqual([5_00_000])
})

it('a parcel inside India carries no customs value', async () => {
  const at = await seed([{ price: 5_00_000, quantity: 1 }], {
    shippingPaise: 0,
    discountPaise: 1_00_000,
    country: 'IN',
  })
  expect((await declared(at)).sent.lines[0]).not.toHaveProperty('customsPaise')
})
