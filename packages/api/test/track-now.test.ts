import { createDb, order, orderNote, shipment, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import {
  FakeShippingProvider,
  type ShippingProviderFactory,
  ShippingRegistry,
  type Tracking,
} from '@commerce/shipping'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { editShipmentTracking, trackNow } from '../src/services/track-now'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const SECRET = 'x'.repeat(32)

const track = vi.fn<(awb: string) => Promise<Tracking>>()
const registry = new ShippingRegistry().register({
  id: 'fake',
  label: 'Fake Courier',
  fields: [],
  capabilities: [],
  validateConfig: (config: unknown) => ({ ok: true, config }),
  create: () => Object.assign(new FakeShippingProvider(), { track }),
} as unknown as ShippingProviderFactory<unknown>)

const moving = (waybill: string): Tracking => ({
  waybill,
  status: 'in_transit',
  events: [{ at: '2026-12-21T10:00:00.000Z', status: 'in_transit', description: 'Picked up' }],
})

beforeEach(async () => {
  await resetDb(owner)
  track.mockReset().mockImplementation(async (awb) => moving(awb))
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

/** A parcel with a hand-typed number, saved under `provider`. */
async function seed(provider: string) {
  const [s] = await owner
    .insert(store)
    .values({ slug: 'track-now', name: 'Waimers', shipping: { enabled: ['fake'] } })
    .returning()
  if (!s) throw new Error('seed')
  const [o] = await owner
    .insert(order)
    .values({ storeId: s.id, number: 1, status: 'open', subtotalPaise: 100, totalPaise: 100 })
    .returning()
  if (!o) throw new Error('seed')
  const [p] = await owner
    .insert(shipment)
    .values({ storeId: s.id, orderId: o.id, provider, waybill: 'AWB1', status: 'created' })
    .returning()
  if (!p) throw new Error('seed')
  return { storeId: s.id, id: p.id }
}
const saved = async (id: string) =>
  (await owner.select().from(shipment).where(eq(shipment.id, id)))[0]

describe('trackNow', () => {
  it('records the courier status as soon as the number is saved', async () => {
    const { storeId, id } = await seed('fake')
    await withStore(app, storeId, (tx) => trackNow(tx, storeId, registry, SECRET, id))
    expect(track).toHaveBeenCalledWith('AWB1')
    expect((await saved(id))?.status).toBe('in_transit')
  })

  it('keeps the number when the courier does not know it yet', async () => {
    const { storeId, id } = await seed('fake')
    track.mockRejectedValue(new Error('no record'))
    const row = await withStore(app, storeId, (tx) => trackNow(tx, storeId, registry, SECRET, id))
    expect(row).toBeNull()
    expect(await saved(id)).toMatchObject({ waybill: 'AWB1', status: 'created' })
  })

  it('does not hold up the save for a slow courier', async () => {
    const { storeId, id } = await seed('fake')
    track.mockReturnValue(new Promise(() => {}))
    const row = await withStore(app, storeId, (tx) =>
      trackNow(tx, storeId, registry, SECRET, id, 20),
    )
    expect(row).toBeNull()
  })

  it('asks nobody about a courier without an app', async () => {
    const { storeId, id } = await seed('manual')
    await withStore(app, storeId, (tx) => trackNow(tx, storeId, registry, SECRET, id))
    expect(track).not.toHaveBeenCalled()
  })
})

describe('editShipmentTracking', () => {
  const edit = (s: { storeId: string; id: string }, input: { waybill: string; courier?: string }) =>
    withStore(app, s.storeId, (tx) =>
      editShipmentTracking(tx, s.storeId, registry, SECRET, s.id, input, 'a@b.test'),
    )

  it('links a hand-entered parcel to the connected app and tracks the new number', async () => {
    const s = await seed('manual')
    await edit(s, { waybill: 'AWB2', courier: 'Fake Courier' })
    expect(await saved(s.id)).toMatchObject({
      provider: 'fake',
      waybill: 'AWB2',
      status: 'in_transit',
    })
  })

  it('leaves a courier without an app as it was', async () => {
    const s = await seed('manual')
    await edit(s, { waybill: 'AWB2', courier: 'India Post' })
    expect(await saved(s.id)).toMatchObject({ provider: 'manual', status: 'created' })
  })

  it('links a parcel saved earlier under the bare name, with no empty timeline line', async () => {
    const s = await seed('Fake Courier')
    await owner.update(shipment).set({ carrier: 'Fake Courier' }).where(eq(shipment.id, s.id))
    await edit(s, { waybill: 'AWB1', courier: 'Fake Courier' })
    expect((await saved(s.id))?.provider).toBe('fake')
    expect(await owner.select().from(orderNote)).toHaveLength(0)
  })
})
