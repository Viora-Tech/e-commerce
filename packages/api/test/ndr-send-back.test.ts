import { createDb, order, shipment, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { FakeShippingProvider, fakeShippingFactory, ShippingRegistry } from '@commerce/shipping'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { actOnNdr } from '../src/services/shipments-operations.service'

/** "Send back" on a failed delivery, on a stub courier: no courier API is ever called. */

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

/** Every call the stub courier got, by name. */
let asked: string[] = []

const courier = (returnsByCancel: boolean) =>
  new ShippingRegistry().register({
    ...fakeShippingFactory,
    capabilities: [
      ...fakeShippingFactory.capabilities,
      'ndr' as const,
      ...(returnsByCancel ? (['rto_after_pickup'] as const) : []),
    ],
    create: () =>
      Object.assign(new FakeShippingProvider(), {
        cancel: async () => {
          asked.push('cancel')
        },
        ndrAction: async (input: { action: string }) => {
          asked.push(`ndr:${input.action}`)
          return { accepted: true }
        },
      }),
  })

async function seed() {
  const [s] = await owner
    .insert(store)
    .values({ slug: 'ndr', name: 'ndr', shipping: { enabled: ['fake'] } })
    .returning()
  const storeId = s?.id as string
  const [o] = await owner
    .insert(order)
    .values({ storeId, number: 7, status: 'open', subtotalPaise: 100, totalPaise: 100 })
    .returning()
  const [row] = await owner
    .insert(shipment)
    .values({
      storeId,
      orderId: o?.id as string,
      provider: 'fake',
      waybill: 'AWB1',
      status: 'in_transit',
      ndrStatus: 'pending',
    })
    .returning()
  return { storeId, shipmentId: row?.id as string }
}

const act = (
  t: { storeId: string; shipmentId: string },
  action: 'reattempt' | 'rto',
  returnsByCancel: boolean,
) =>
  withStore(app, t.storeId, (tx) =>
    actOnNdr(tx, t.storeId, courier(returnsByCancel), 'secret', {
      shipmentId: t.shipmentId,
      action,
    }),
  )

const shipmentOf = async (id: string) =>
  (await owner.select().from(shipment).where(eq(shipment.id, id)))[0]

beforeEach(async () => {
  asked = []
  await resetDb(owner)
})

describe('Send back on a failed delivery', () => {
  it('goes through the cancel for a courier that returns that way (Delhivery)', async () => {
    const t = await seed()
    await act(t, 'rto', true)
    expect(asked).toEqual(['cancel'])
    expect(await shipmentOf(t.shipmentId)).toMatchObject({
      status: 'rto',
      ndrStatus: 'action_taken',
    })
  })

  it('stays a failed-delivery action for a courier that takes it there', async () => {
    const t = await seed()
    await act(t, 'rto', false)
    expect(asked).toEqual(['ndr:rto'])
  })

  it('leaves Re-attempt as it was', async () => {
    const t = await seed()
    await act(t, 'reattempt', true)
    expect(asked).toEqual(['ndr:reattempt'])
    expect((await shipmentOf(t.shipmentId))?.status).toBe('in_transit')
  })
})
