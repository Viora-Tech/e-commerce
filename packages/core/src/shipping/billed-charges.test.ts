/** SOURCE OF TRUTH: billed courier charge tests (database) — applyBilledCharges keeps the booked charge and records the bill, re-imports change nothing, another store's AWB is not touched; syncBilledCharges asks only billedCharges couriers on their days; listWeightDisputes and productRecharges list re-charged parcels only. */
import {
  createDb,
  order,
  orderLine,
  product,
  shipment,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import type { BilledCharge, ShippingProvider } from '@commerce/shipping'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { applyBilledCharges, dueForBillAsk, syncBilledCharges } from './billed-charges'
import { listWeightDisputes, productRecharges } from './weight-disputes'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const NOW = new Date('2026-12-02T09:30:00Z')
const HOUR = 3_600_000
const DAY = 24 * HOUR
const ago = (ms: number) => new Date(NOW.getTime() - ms)
let n = 0

async function seedStore(slug = 's') {
  const [s] = await owner.insert(store).values({ slug, name: slug }).returning()
  if (!s) throw new Error('seed')
  return s.id
}

async function seedShipment(
  storeId: string,
  values: Partial<typeof shipment.$inferInsert> = {},
  productId?: string,
) {
  n += 1
  const [o] = await owner
    .insert(order)
    .values({ storeId, number: n, status: 'open', subtotalPaise: 1000, totalPaise: 1000 })
    .returning()
  if (productId) {
    const [v] = await owner
      .insert(variant)
      .values({ storeId, productId, title: `V${n}`, pricePaise: 1000 })
      .returning()
    await owner.insert(orderLine).values({
      storeId,
      orderId: o?.id as string,
      variantId: v?.id as string,
      quantity: 1,
      unitPricePaise: 1000,
    })
  }
  const [row] = await owner
    .insert(shipment)
    .values({
      storeId,
      orderId: o?.id as string,
      provider: 'delhivery',
      waybill: `90000${n}`,
      weightGrams: 1470,
      courierChargePaise: 25_000,
      insured: true,
      insurancePaise: 5000,
      createdAt: ago(2 * DAY),
      ...values,
    })
    .returning()
  if (!row) throw new Error('seed')
  return row
}

const get = async (id: string) =>
  (await owner.select().from(shipment).where(eq(shipment.id, id)))[0]

const reweigh: BilledCharge = {
  freightPaise: 76_939,
  initialPaise: 26_288,
  insurancePaise: 7551,
  chargedWeightGrams: 4062,
  zone: 'D',
  mode: 'E',
  at: new Date('2026-12-02T08:55:11Z'),
  entries: [
    {
      at: '2026-11-30T15:46:07.000Z',
      paise: 26_288,
      kind: 'freight',
      status: 'Manifested',
      ref: 'TX1',
    },
    { at: '2026-12-02T08:55:11.000Z', paise: -26_288, kind: 'freight', ref: 'TX6' },
    { at: '2026-12-02T08:55:11.000Z', paise: 76_939, kind: 'freight', ref: 'TX3' },
  ],
}

describe('applyBilledCharges', () => {
  it('records the bill, keeps the courier first charge as booked, and profit reads the bill', async () => {
    const storeId = await seedStore()
    const s = await seedShipment(storeId)
    const r = await withStore(app, storeId, (tx) =>
      applyBilledCharges(
        tx,
        'delhivery',
        new Map([
          [s.waybill, reweigh],
          ['404', reweigh],
        ]),
        {
          source: 'import',
          now: NOW,
        },
      ),
    )
    expect(r).toEqual({ matched: 1, updated: 1, unmatched: ['404'] })
    const row = await get(s.id)
    expect(row).toMatchObject({
      courierChargePaise: 76_939,
      billedChargePaise: 76_939,
      bookedChargePaise: 26_288,
      insurancePaise: 7551,
      billedInsurancePaise: 7551,
      bookedInsurancePaise: 5000,
      chargedWeightGrams: 4062,
      billedZone: 'D',
      billedMode: 'E',
      billedSource: 'import',
    })
    expect(row?.billedAt?.toISOString()).toBe('2026-12-02T08:55:11.000Z')
    expect(row?.chargeHistory).toHaveLength(3)
  })

  it('a second import of the same bill changes nothing; a later one keeps the first booked charge', async () => {
    const storeId = await seedStore()
    const s = await seedShipment(storeId)
    const apply = (bill: BilledCharge) =>
      withStore(app, storeId, (tx) =>
        applyBilledCharges(tx, 'delhivery', new Map([[s.waybill, bill]]), {
          source: 'import',
          now: NOW,
        }),
      )
    await apply(reweigh)
    expect((await apply(reweigh)).updated).toBe(0)
    await apply({ ...reweigh, freightPaise: 80_000, initialPaise: 76_939, entries: [] })
    const row = await get(s.id)
    expect(row?.bookedChargePaise).toBe(26_288)
    expect(row?.courierChargePaise).toBe(80_000)
    expect(row?.chargeHistory).toHaveLength(3)
  })

  it('uses the stored charge as booked when the bill has no first charge, and never reaches another store', async () => {
    const a = await seedStore('a')
    const b = await seedStore('b')
    const mine = await seedShipment(a)
    const theirs = await seedShipment(b, { waybill: 'THEIRS' })
    const r = await withStore(app, a, (tx) =>
      applyBilledCharges(
        tx,
        'delhivery',
        new Map<string, BilledCharge>([
          [mine.waybill, { freightPaise: 30_000 }],
          ['THEIRS', { freightPaise: 99_000 }],
        ]),
        { source: 'import', now: NOW },
      ),
    )
    expect(r.unmatched).toEqual(['THEIRS'])
    expect((await get(mine.id))?.bookedChargePaise).toBe(25_000)
    expect((await get(theirs.id))?.courierChargePaise).toBe(25_000)
  })
})

describe('syncBilledCharges', () => {
  const courier = (asked: string[][]): ShippingProvider =>
    ({
      id: 'shiprocket',
      label: 'Shiprocket',
      async billedCharges(refs) {
        asked.push(refs.map((r) => r.waybill))
        return new Map(
          refs.map((r) => [r.waybill, { freightPaise: 9000, chargedWeightGrams: 2000 }]),
        )
      },
    }) as ShippingProvider

  it('asks only shipments due today, in one batch, and records the bill', async () => {
    const storeId = await seedStore()
    const due = await seedShipment(storeId, {
      provider: 'shiprocket',
      createdAt: ago(3 * HOUR + 10 * 60_000),
    })
    await seedShipment(storeId, { provider: 'shiprocket', createdAt: ago(HOUR) })
    await seedShipment(storeId, { provider: 'shiprocket', createdAt: ago(31 * DAY) })
    await seedShipment(storeId, {
      provider: 'shiprocket',
      status: 'cancelled',
      createdAt: ago(3 * HOUR),
    })
    const asked: string[][] = []
    const r = await syncBilledCharges(app, storeId, [courier(asked)], {
      now: NOW,
      runEveryMs: HOUR,
    })
    expect(asked).toEqual([[due.waybill]])
    expect(r).toEqual({ asked: 1, updated: 1, failed: 0 })
    expect((await get(due.id))?.billedSource).toBe('api')
    expect(dueForBillAsk(ago(27 * HOUR + 1), NOW, HOUR)).toBe(true)
    expect(dueForBillAsk(ago(28 * HOUR + 1), NOW, HOUR)).toBe(false)
  })
})

describe('weight disputes', () => {
  it('lists re-charged parcels only, with the extra, and warns a product after two', async () => {
    const storeId = await seedStore()
    const [p] = await owner
      .insert(product)
      .values({ storeId, handle: 'pad', title: 'Glass pad', status: 'active' })
      .returning()
    const productId = p?.id as string
    const heavy = {
      billedChargePaise: 76_939,
      bookedChargePaise: 26_288,
      chargedWeightGrams: 4062,
      billedAt: NOW,
    }
    await seedShipment(storeId, heavy, productId)
    await seedShipment(storeId, { ...heavy, billedAt: ago(DAY) }, productId)
    // Billed as booked: not a dispute. Cancelled: never.
    await seedShipment(storeId, {
      billedChargePaise: 25_000,
      bookedChargePaise: 25_000,
      chargedWeightGrams: 1470,
    })
    await seedShipment(storeId, { ...heavy, status: 'cancelled' }, productId)
    const list = await withStore(app, storeId, (tx) =>
      listWeightDisputes(tx, { page: 1, perPage: 25 }),
    )
    expect(list.total).toBe(2)
    expect(list.extraPaise).toBe(2 * 50_651)
    expect(list.items[0]).toMatchObject({
      extraPaise: 50_651,
      weightUpGrams: 2592,
      recharged: true,
    })
    const forProduct = await withStore(app, storeId, (tx) => productRecharges(tx, productId, NOW))
    expect(forProduct.warn).toBe(true)
    expect(forProduct.items).toHaveLength(2)
  })
})
