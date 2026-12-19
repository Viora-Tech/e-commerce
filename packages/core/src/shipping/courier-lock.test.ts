/** SOURCE OF TRUTH: one courier request at a time, tests —
 * a double click, or two staff at once, on Create pickup, Try again or Send back must reach the
 * courier once. The courier here is slow, so both presses are always running together.
 */
import { address, createDb, order, shipment, shipmentPickup, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { FakeShippingProvider, type NdrAction } from '@commerce/shipping'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { applyNdrAction } from './ndr'
import { schedulePickup } from './pickup'
import { returnShipmentToSender } from './shipment-cancel'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

/** One booked parcel, waiting at the store or failed on its way. */
async function seed(status: 'created' | 'in_transit') {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'Waimers' }).returning()
  const storeId = s?.id as string
  const [a] = await owner
    .insert(address)
    .values({
      storeId,
      name: 'Asha',
      line1: '12 MG Road',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560001',
      phone: '9999999999',
    })
    .returning()
  const [o] = await owner
    .insert(order)
    .values({
      storeId,
      number: 7,
      status: 'open',
      subtotalPaise: 1000,
      totalPaise: 1000,
      paymentMethod: 'prepaid',
      email: 'asha@example.com',
      shippingAddressId: a?.id as string,
    })
    .returning()
  const [row] = await owner
    .insert(shipment)
    .values({
      storeId,
      orderId: o?.id as string,
      provider: 'fake',
      waybill: 'AWB7',
      weightGrams: 1000,
      status,
      ...(status === 'in_transit' ? { ndrStatus: 'pending', ndrReason: 'Door locked' } : {}),
    })
    .returning()
  return { storeId, shipmentId: row?.id as string }
}

/** A courier that takes 300 ms to answer and writes down everything it is asked. */
function slowCourier(pickupPerParcel = false) {
  const asked: string[] = []
  const answer = async (what: string) => {
    asked.push(what)
    await new Promise((done) => setTimeout(done, 300))
  }
  const provider = Object.assign(new FakeShippingProvider(), {
    pickupPerParcel,
    defaultPickupLocationName: 'Waimers Sonipat',
    schedulePickup: async () => {
      await answer('pickup')
      return { providerPickupId: `PR${asked.length}` }
    },
    ndrAction: async ({ action }: { action: NdrAction }) => {
      await answer(action)
      return { accepted: true }
    },
    cancel: async () => answer('return'),
  })
  return { provider, asked }
}

describe('Create pickup pressed twice', () => {
  for (const perParcel of [false, true]) {
    it(`asks the courier once (${perParcel ? 'a pickup per parcel' : 'a pickup per day'})`, async () => {
      const { storeId, shipmentId } = await seed('created')
      const { provider, asked } = slowCourier(perParcel)
      const press = () =>
        withStore(app, storeId, (tx) =>
          schedulePickup({ storeId, tx }, provider, {
            shipmentIds: [shipmentId],
            date: '2099-10-27',
            timeFrom: '14:00',
            pickupLocationName: '',
          }),
        )
      const [first, second] = await Promise.all([press(), press()])
      expect(asked).toEqual(['pickup'])
      expect(second.id).toBe(first.id)
      const pickups = await owner.select().from(shipmentPickup)
      expect(pickups).toHaveLength(1)
      expect(pickups[0]).toMatchObject({ status: 'scheduled', expectedPackageCount: 1 })
    })
  }

  it('asks again after the courier refused the first', async () => {
    const { storeId, shipmentId } = await seed('created')
    const { provider, asked } = slowCourier(true)
    const works = provider.schedulePickup
    provider.schedulePickup = async () => {
      provider.schedulePickup = works
      asked.push('refused')
      throw new Error('Pickup closed')
    }
    const press = () =>
      withStore(app, storeId, (tx) =>
        schedulePickup({ storeId, tx }, provider, {
          shipmentIds: [shipmentId],
          date: '2099-10-27',
          timeFrom: '14:00',
          pickupLocationName: '',
        }),
      )
    expect((await press()).status).toBe('failed')
    expect((await press()).status).toBe('scheduled')
    expect(asked).toEqual(['refused', 'pickup'])
  })
})

describe('a failed delivery answered twice', () => {
  const answer = (
    t: { storeId: string; shipmentId: string },
    provider: ReturnType<typeof slowCourier>['provider'],
    action: NdrAction,
    address?: string,
  ) =>
    withStore(app, t.storeId, (tx) =>
      applyNdrAction({ storeId: t.storeId, tx }, provider, t.shipmentId, action, { address }),
    )

  it('tells the courier to try again once', async () => {
    const t = await seed('in_transit')
    const { provider, asked } = slowCourier()
    const rows = await Promise.all([
      answer(t, provider, 'reattempt'),
      answer(t, provider, 'reattempt'),
    ])
    expect(asked).toEqual(['reattempt'])
    for (const r of rows) expect(r).toMatchObject({ ndrStatus: 'action_taken' })
  })

  it('tells the second person when the first gave another answer', async () => {
    const t = await seed('in_transit')
    const { provider, asked } = slowCourier()
    const done = await Promise.allSettled([
      answer(t, provider, 'reattempt'),
      answer(t, provider, 'rto'),
    ])
    expect(asked).toHaveLength(1)
    const refused = done.filter((d) => d.status === 'rejected')
    expect(refused).toHaveLength(1)
    expect(String(refused[0]?.reason)).toMatch(/just answered/)
  })

  it('never drops a second new address silently', async () => {
    const t = await seed('in_transit')
    const { provider, asked } = slowCourier()
    const done = await Promise.allSettled([
      answer(t, provider, 'change_address', '1 New Road'),
      answer(t, provider, 'change_address', '2 New Road'),
    ])
    expect(asked).toEqual(['change_address'])
    expect(done.filter((d) => d.status === 'rejected')).toHaveLength(1)
  })

  it('can be answered again later, when the first is done', async () => {
    const t = await seed('in_transit')
    const { provider, asked } = slowCourier()
    await answer(t, provider, 'reattempt')
    await answer(t, provider, 'reattempt')
    expect(asked).toEqual(['reattempt', 'reattempt'])
  })

  it('Send back: one return, and both presses see it returned', async () => {
    const t = await seed('in_transit')
    const { provider, asked } = slowCourier()
    const press = () =>
      withStore(app, t.storeId, (tx) =>
        returnShipmentToSender({ storeId: t.storeId, tx }, provider, t.shipmentId),
      )
    const rows = await Promise.all([press(), press()])
    expect(asked).toEqual(['return'])
    expect(rows.map((r) => r.status)).toEqual(['rto', 'rto'])
    const [row] = await owner.select().from(shipment).where(eq(shipment.id, t.shipmentId))
    expect(row).toMatchObject({ status: 'rto', ndrStatus: 'action_taken' })
  })
})
