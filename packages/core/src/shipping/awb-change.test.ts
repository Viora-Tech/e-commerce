/** SOURCE OF TRUTH: AWB change tests
 * A courier that moves a parcel to a new AWB (RapidShyp's schedule_pickup, order #2503, 28 Nov
 * 2026), and "Edit tracking" on a courier-booked shipment: the shipment takes the new AWB, its old
 * tracking is cleared, and the order says so.
 */
import {
  address,
  createDb,
  order,
  orderLine,
  orderNote,
  product,
  shipment,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { FakeShippingProvider } from '@commerce/shipping'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { awbChangedNoteBody } from './awb-change'
import { schedulePickup } from './pickup'
import { createShipmentForOrder } from './shipments'
import { trackingEditable, updateShipmentTracking } from './tracking-edit'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

/** An open COD order of one pad, shipping from Sonipat. */
async function seedOrder() {
  const [s] = await owner
    .insert(store)
    .values({
      slug: 'awb-change',
      name: 'Waimers',
      shipping: {
        enabled: ['fake'],
        policy: {
          originPincode: '131028',
          warehouse: {
            name: 'Waimers HQ',
            line1: 'Plot 4',
            city: 'Sonipat',
            state: 'HR',
            phone: '9',
          },
        },
      },
    })
    .returning()
  if (!s) throw new Error('seed')
  const [a] = await owner
    .insert(address)
    .values({
      storeId: s.id,
      name: 'Asha',
      line1: '12 MG Road',
      city: 'Kochi',
      stateCode: 'KL',
      pincode: '682301',
      phone: '9999999999',
    })
    .returning()
  const [o] = await owner
    .insert(order)
    .values({
      storeId: s.id,
      number: 2503,
      status: 'open',
      subtotalPaise: 199900,
      totalPaise: 199900,
      paymentMethod: 'cod',
      email: 'asha@example.com',
      shippingAddressId: a?.id,
    })
    .returning()
  if (!o) throw new Error('seed')
  const [p] = await owner
    .insert(product)
    .values({ storeId: s.id, handle: 'p', title: 'Pad', status: 'active' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({ storeId: s.id, productId: p?.id as string, title: 'Default', pricePaise: 199900 })
    .returning()
  await owner.insert(orderLine).values({
    storeId: s.id,
    orderId: o.id,
    variantId: v?.id as string,
    title: 'Pad',
    variantTitle: 'Default',
    quantity: 1,
    unitPricePaise: 199900,
  })
  return { storeId: s.id, orderId: o.id }
}

/** A RapidShyp-like courier: books on OLD-1, and re-assigns it to NEW-2 when the pickup is asked. */
function courier(booking: { waybill: string; awbChangedFrom?: string } = { waybill: 'OLD-1' }) {
  return Object.assign(new FakeShippingProvider(), {
    pickupPerParcel: true,
    createShipment: async () => ({ ...booking, providerRef: '2503' }),
    schedulePickup: async () => ({
      providerPickupId: 'NEW-2',
      awbChanges: [{ from: 'OLD-1', to: 'NEW-2' }],
    }),
  })
}

const notesOf = (storeId: string, orderId: string) =>
  withStore(app, storeId, (tx) =>
    tx
      .select({ body: orderNote.body, author: orderNote.author })
      .from(orderNote)
      .where(eq(orderNote.orderId, orderId)),
  )

describe('a courier re-assigns the AWB', () => {
  it('at Create pickup: the shipment moves to the new AWB, tracking cleared, a system note', async () => {
    const { storeId, orderId } = await seedOrder()
    const provider = courier()
    const row = await withStore(app, storeId, (tx) =>
      createShipmentForOrder({ storeId, tx }, provider, orderId),
    )
    await withStore(app, storeId, (tx) =>
      tx
        .update(shipment)
        .set({
          tracking: { waybill: 'OLD-1', status: 'created', events: [] },
          trackingUrl: 'https://track.example/OLD-1',
        })
        .where(eq(shipment.id, row.id)),
    )
    await withStore(app, storeId, (tx) =>
      schedulePickup({ storeId, tx }, provider, {
        shipmentIds: [row.id],
        date: '2099-11-28',
        timeFrom: '14:00',
        pickupLocationName: '',
      }),
    )
    const [after] = await withStore(app, storeId, (tx) =>
      tx.select().from(shipment).where(eq(shipment.id, row.id)),
    )
    expect(after?.waybill).toBe('NEW-2')
    expect(after?.tracking).toBeNull()
    expect(after?.trackingUrl).toBeNull()
    expect(after?.pickupId).not.toBeNull()
    const notes = await notesOf(storeId, orderId)
    expect(notes).toContainEqual({
      body: awbChangedNoteBody(provider.label, 'OLD-1', 'NEW-2'),
      author: 'system',
    })
    expect(awbChangedNoteBody('RapidShyp', 'OLD-1', 'NEW-2')).toContain(
      'RapidShyp changed AWB from OLD-1 to NEW-2',
    )
  })

  it('during the booking itself: the shipment is saved on the new AWB and the order says so', async () => {
    const { storeId, orderId } = await seedOrder()
    const provider = courier({ waybill: 'NEW-2', awbChangedFrom: 'OLD-1' })
    const row = await withStore(app, storeId, (tx) =>
      createShipmentForOrder({ storeId, tx }, provider, orderId),
    )
    expect(row.waybill).toBe('NEW-2')
    const notes = await notesOf(storeId, orderId)
    expect(notes).toContainEqual({
      body: awbChangedNoteBody(provider.label, 'OLD-1', 'NEW-2'),
      author: 'system',
    })
  })
})

describe('Edit tracking on a courier-booked shipment', () => {
  it('is offered while the parcel is on its way, never once it is done', () => {
    for (const s of ['created', 'picked_up', 'in_transit', 'out_for_delivery']) {
      expect(trackingEditable(s, true)).toBe(true)
    }
    for (const s of ['delivered', 'rto', 'lost', 'cancelled']) {
      expect(trackingEditable(s, true)).toBe(false)
    }
    expect(trackingEditable('delivered', false)).toBe(true)
    expect(trackingEditable('cancelled', false)).toBe(false)
  })

  it('takes the new AWB, clears the old tracking and moves the tracking link to it', async () => {
    const { storeId, orderId } = await seedOrder()
    const row = await withStore(app, storeId, (tx) =>
      createShipmentForOrder({ storeId, tx }, courier(), orderId),
    )
    await withStore(app, storeId, (tx) =>
      tx
        .update(shipment)
        .set({
          status: 'in_transit',
          tracking: { waybill: 'OLD-1', status: 'in_transit', events: [] },
          trackingUrl: 'https://track.example/OLD-1',
        })
        .where(eq(shipment.id, row.id)),
    )
    const r = await withStore(app, storeId, (tx) =>
      updateShipmentTracking(
        { storeId, tx },
        row.id,
        { waybill: 'NEW-2', trackingUrl: 'https://track.example/OLD-1' },
        'owner@example.com',
        { courierBooked: true },
      ),
    )
    expect(r.changed).toBe(true)
    expect(r.shipment.waybill).toBe('NEW-2')
    expect(r.shipment.tracking).toBeNull()
    expect(r.shipment.trackingUrl).toBe('https://track.example/NEW-2')
    const notes = await notesOf(storeId, orderId)
    expect(notes.some((n) => n.body.includes('AWB OLD-1 → NEW-2'))).toBe(true)
  })

  it('refuses a delivered courier-booked parcel', async () => {
    const { storeId, orderId } = await seedOrder()
    const row = await withStore(app, storeId, (tx) =>
      createShipmentForOrder({ storeId, tx }, courier(), orderId),
    )
    await withStore(app, storeId, (tx) =>
      tx.update(shipment).set({ status: 'delivered' }).where(eq(shipment.id, row.id)),
    )
    await expect(
      withStore(app, storeId, (tx) =>
        updateShipmentTracking({ storeId, tx }, row.id, { waybill: 'NEW-2' }, 'owner@example.com', {
          courierBooked: true,
        }),
      ),
    ).rejects.toMatchObject({ message: expect.stringContaining('no longer on its way') })
  })
})
