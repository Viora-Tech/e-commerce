/** SOURCE OF TRUTH: syncActualCharges tests (database) — the billed courier charge read back after booking: fills an empty charge, never a typed one, only on its asking days, only for couriers that can say. */
import { createDb, order, shipment, store } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import type { CancelRef, ShippingProvider } from '@commerce/shipping'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { dueForChargeAsk, syncActualCharges } from './actual-charge'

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
const RUN = HOUR
const ago = (ms: number) => new Date(NOW.getTime() - ms)

let n = 0

async function seedStore() {
  const [s] = await owner.insert(store).values({ slug: 's', name: 'S' }).returning()
  if (!s) throw new Error('seed')
  return s.id
}

async function seedShipment(
  storeId: string,
  values: Partial<typeof shipment.$inferInsert> & { createdAt: Date },
) {
  n += 1
  const [o] = await owner
    .insert(order)
    .values({ storeId, number: n, status: 'open', subtotalPaise: 1000, totalPaise: 1000 })
    .returning()
  const [row] = await owner
    .insert(shipment)
    .values({
      storeId,
      orderId: o?.id as string,
      provider: 'shiprocket',
      waybill: `AWB${n}`,
      providerRef: `SR${n}`,
      updatedAt: values.createdAt,
      ...values,
    })
    .returning()
  if (!row) throw new Error('seed')
  return row.id
}

const chargeOf = async (id: string) =>
  (await owner.select().from(shipment).where(eq(shipment.id, id)))[0]?.courierChargePaise

/** A courier double: `actualCharge` answers from a table keyed by `providerRef`, never the network. */
function courier(
  id: string,
  answers: Record<string, number | null | Error> | null,
  onAsk?: (ref: CancelRef) => Promise<void>,
): ShippingProvider & { asked: string[] } {
  const asked: string[] = []
  const unused = async () => {
    throw new Error('unused')
  }
  return {
    id,
    label: id,
    quoteIsCharge: false,
    asked,
    checkServiceability: unused,
    createShipment: unused,
    track: unused,
    cancel: unused,
    verifyCredentials: unused,
    ...(answers
      ? {
          async actualCharge(ref: CancelRef) {
            asked.push(ref.providerRef ?? '')
            await onAsk?.(ref)
            const a = answers[ref.providerRef ?? '']
            if (a instanceof Error) throw a
            return a ?? null
          },
        }
      : {}),
  }
}

describe('dueForChargeAsk', () => {
  it('asks 3 h after booking, then once a day, and stops after 7 days', () => {
    expect(dueForChargeAsk(ago(2 * HOUR), NOW, RUN)).toBe(false)
    expect(dueForChargeAsk(ago(3 * HOUR), NOW, RUN)).toBe(true)
    expect(dueForChargeAsk(ago(3.5 * HOUR), NOW, RUN)).toBe(true)
    expect(dueForChargeAsk(ago(4 * HOUR), NOW, RUN)).toBe(false)
    expect(dueForChargeAsk(ago(12 * HOUR), NOW, RUN)).toBe(false)
    expect(dueForChargeAsk(ago(DAY + 3 * HOUR), NOW, RUN)).toBe(true)
    expect(dueForChargeAsk(ago(6 * DAY + 3 * HOUR), NOW, RUN)).toBe(true)
    expect(dueForChargeAsk(ago(7 * DAY + 3 * HOUR), NOW, RUN)).toBe(false)
  })
})

describe('syncActualCharges', () => {
  it('fills an empty charge from the courier bill', async () => {
    const storeId = await seedStore()
    const id = await seedShipment(storeId, { createdAt: ago(3 * HOUR + 10 * 60_000) })
    const sr = courier('shiprocket', { [`SR${n}`]: 7447 })
    const r = await syncActualCharges(app, storeId, [sr], { now: NOW, runEveryMs: RUN })
    expect(r).toEqual({ asked: 1, recorded: 1, failed: 0 })
    expect(await chargeOf(id)).toBe(7447)
  })

  it('never replaces a charge the merchant typed, before or during the ask', async () => {
    const storeId = await seedStore()
    const typed = await seedShipment(storeId, {
      createdAt: ago(3 * HOUR + 60_000),
      courierChargePaise: 9000,
    })
    const racing = await seedShipment(storeId, { createdAt: ago(3 * HOUR + 60_000) })
    const racingRef = `SR${n}`
    const sr = courier('shiprocket', { [racingRef]: 7447 }, async () => {
      // The merchant saves Profit > Courier charge while the courier is being asked.
      await owner.update(shipment).set({ courierChargePaise: 0 }).where(eq(shipment.id, racing))
    })
    const r = await syncActualCharges(app, storeId, [sr], { now: NOW, runEveryMs: RUN })
    expect(sr.asked).toEqual([racingRef])
    expect(r.recorded).toBe(0)
    expect(await chargeOf(typed)).toBe(9000)
    expect(await chargeOf(racing)).toBe(0)
  })

  it('asks only on its asking days and stops after the window', async () => {
    const storeId = await seedStore()
    const fresh = await seedShipment(storeId, { createdAt: ago(HOUR) })
    const midDay = await seedShipment(storeId, { createdAt: ago(DAY + 10 * HOUR) })
    const lastDay = await seedShipment(storeId, { createdAt: ago(6 * DAY + 3.5 * HOUR) })
    const lastRef = `SR${n}`
    const old = await seedShipment(storeId, { createdAt: ago(7 * DAY + 3.5 * HOUR) })
    const cancelled = await seedShipment(storeId, {
      createdAt: ago(3.5 * HOUR),
      status: 'cancelled',
    })
    const answers = Object.fromEntries(Array.from({ length: n + 1 }, (_, i) => [`SR${i}`, 5000]))
    const sr = courier('shiprocket', answers)
    await syncActualCharges(app, storeId, [sr], { now: NOW, runEveryMs: RUN })
    expect(sr.asked).toEqual([lastRef])
    expect(await chargeOf(lastDay)).toBe(5000)
    for (const id of [fresh, midDay, old, cancelled]) expect(await chargeOf(id)).toBeNull()
  })

  it('leaves couriers without actualCharge alone, and keeps a failed or unpriced ask empty', async () => {
    const storeId = await seedStore()
    const at = ago(3.5 * HOUR)
    const rapidshyp = await seedShipment(storeId, { provider: 'rapidshyp', createdAt: at })
    const delhivery = await seedShipment(storeId, { provider: 'delhivery', createdAt: at })
    const unpriced = await seedShipment(storeId, { createdAt: at })
    const unpricedRef = `SR${n}`
    const broken = await seedShipment(storeId, { createdAt: at })
    const brokenRef = `SR${n}`
    const sr = courier('shiprocket', { [unpricedRef]: null, [brokenRef]: new Error('down') })
    const r = await syncActualCharges(
      app,
      storeId,
      [sr, courier('rapidshyp', null), courier('delhivery', null)],
      { now: NOW, runEveryMs: RUN },
    )
    expect(r).toEqual({ asked: 2, recorded: 0, failed: 1 })
    for (const id of [rapidshyp, delhivery, unpriced, broken]) expect(await chargeOf(id)).toBeNull()
  })
})
