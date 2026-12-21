/** Switching a courier off: no new work reaches it, parcels already booked with it keep working. */
import {
  address,
  createDb,
  inventoryLevel,
  location,
  order,
  orderLine,
  product,
  shipment,
  shippingRate,
  shippingZone,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { FakeShippingProvider, fakeShippingFactory, ShippingRegistry } from '@commerce/shipping'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { courierStates, setCourierActive } from '../src/services/courier-switch.service'
import { prepareShipments } from '../src/services/create-shipment.service'
import {
  listPickupOptionsForStore,
  listWalletCards,
} from '../src/services/shipments-operations.service'
import { bulkBookShipments } from '../src/services/shipments-workspace.service'
import {
  bookShipment,
  cancelStoreShipment,
  refreshShipmentTracking,
  tryEstimate,
} from '../src/services/shipping.service'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const secret = 'test-settings-secret'

let clock = Date.now()
/** A pretend courier under a real courier's id; no network. */
const courier = (id: string, label: string) => {
  class Named extends FakeShippingProvider {
    override readonly id = id as never
    override readonly label = label as never
  }
  return { ...fakeShippingFactory, id, label, create: () => new Named(() => (clock += 7919)) }
}
const registry = new ShippingRegistry()
  .register(courier('delhivery', 'Delhivery'))
  .register(courier('rapidshyp', 'RapidShyp'))

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

async function seed() {
  const [s] = await owner
    .insert(store)
    .values({
      slug: 'w',
      name: 'w',
      shipping: {
        enabled: ['delhivery', 'rapidshyp'],
        providers: { delhivery: { apiToken: 'saved-login' } },
        policy: { warehouse: { name: 'HQ', line1: 'Plot 4', city: 'Sonipat', state: 'HR' } },
        courierRule: { mode: 'preferred', providerId: 'delhivery' },
      },
    })
    .returning()
  const storeId = s?.id as string
  await owner
    .insert(location)
    .values({ storeId, name: 'Sonipat', isDefault: true, fulfilsOnlineOrders: true })
  const [p] = await owner
    .insert(product)
    .values({ storeId, handle: 'pad', title: 'Glasspad', status: 'active' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({
      storeId,
      productId: p?.id as string,
      title: 'Black',
      pricePaise: 100000,
      weightGrams: 400,
    })
    .returning()
  const variantId = v?.id as string
  await owner.insert(inventoryLevel).values({ storeId, variantId, onHand: 10 })
  return { storeId, variantId }
}

async function paidOrder(storeId: string, variantId: string, number: number) {
  const [a] = await owner
    .insert(address)
    .values({
      storeId,
      name: 'Raj',
      line1: '1B Main Road',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560037',
      phone: '9777922152',
    })
    .returning()
  const [o] = await owner
    .insert(order)
    .values({
      storeId,
      number,
      status: 'open',
      paymentStatus: 'paid',
      fulfillmentStatus: 'unfulfilled',
      checkoutPaidAt: new Date(),
      subtotalPaise: 100000,
      totalPaise: 100000,
      paymentMethod: 'prepaid',
      email: 'raj@example.in',
      shippingAddressId: a?.id as string,
    })
    .returning()
  const orderId = o?.id as string
  await owner.insert(orderLine).values({
    storeId,
    orderId,
    variantId,
    title: 'Glasspad',
    variantTitle: 'Black',
    quantity: 1,
    unitPricePaise: 100000,
  })
  return orderId
}

describe('a courier switched off', () => {
  it('changes only the switch in the saved settings, and needs a connected courier', async () => {
    const { storeId } = await seed()
    const before = (await owner.select().from(store).where(eq(store.id, storeId)))[0]
      ?.shipping as object
    await withStore(app, storeId, (tx) =>
      setCourierActive(tx, storeId, registry, 'delhivery', false),
    )
    const [s] = await owner.select().from(store).where(eq(store.id, storeId))
    // The ship-from PIN nobody set stays unset, the login as it was.
    expect(s?.shipping).toEqual({ ...before, inactive: ['delhivery'] })
    await expect(
      withStore(app, storeId, (tx) => setCourierActive(tx, storeId, registry, 'dtdc', false)),
    ).rejects.toThrow('Connect this courier first.')
  })

  it('says what switching it off leaves uncovered', async () => {
    const { storeId } = await seed()
    const [z] = await owner
      .insert(shippingZone)
      .values({ storeId, name: 'Abroad', countryCodes: ['AE'], stateCodes: [] })
      .returning()
    await owner.insert(shippingRate).values({
      storeId,
      zoneId: z?.id as string,
      name: 'Standard abroad',
      pricePaise: 0,
      courierAppId: 'rapidshyp',
    })
    const states = () =>
      withStore(app, storeId, (tx) => courierStates(tx, storeId, registry, secret))
    const [delhivery, rapidshyp] = await states()
    expect(delhivery).toMatchObject({
      active: true,
      impact: { last: false, onlyCod: false, bookingRule: true, rates: [] },
    })
    expect(rapidshyp?.impact?.rates).toEqual(['Standard abroad'])

    await withStore(app, storeId, (tx) =>
      setCourierActive(tx, storeId, registry, 'delhivery', false),
    )
    const [off, only] = await states()
    expect(off).toMatchObject({ id: 'delhivery', active: false, impact: null })
    expect(only?.impact).toMatchObject({ last: true, onlyCod: true })
  })

  it('gets no new work; a parcel booked before keeps its tracking, pickup, wallet and cancel', async () => {
    const { storeId, variantId } = await seed()
    const [first, second, third] = [
      await paidOrder(storeId, variantId, 3001),
      await paidOrder(storeId, variantId, 3002),
      await paidOrder(storeId, variantId, 3003),
    ]
    const run = <T>(fn: Parameters<typeof withStore<T>>[2]) => withStore(app, storeId, fn)
    const old = await run((tx) =>
      bookShipment(tx, storeId, registry, secret, first, { providerId: 'delhivery' }),
    )
    await run((tx) => setCourierActive(tx, storeId, registry, 'delhivery', false))

    // New work: not offered, refused by name, and the booking rule that names it falls back.
    const draft = await run((tx) => prepareShipments(tx, storeId, registry, secret, [second]))
    expect(draft.couriers.map((c) => c.id)).toEqual(['rapidshyp'])
    await expect(
      run((tx) => bookShipment(tx, storeId, registry, secret, second, { providerId: 'delhivery' })),
    ).rejects.toThrow('Delhivery is switched off')
    const [picked] = await run((tx) =>
      bulkBookShipments(tx, storeId, registry, secret, {
        orderIds: [second],
        courierOverrides: { [second]: 'delhivery' },
        serviceOverrides: {},
      }),
    )
    expect(picked).toMatchObject({ ok: false, error: expect.stringContaining('switched off') })
    const [ruled] = await run((tx) =>
      bulkBookShipments(tx, storeId, registry, secret, { orderIds: [third] }),
    )
    expect(ruled?.ok).toBe(true)
    const [booked] = await owner.select().from(shipment).where(eq(shipment.orderId, third))
    expect(booked?.provider).toBe('rapidshyp')

    // The parcel booked before.
    await expect(
      run((tx) => refreshShipmentTracking(tx, storeId, registry, secret, old.id)),
    ).resolves.toBeDefined()
    const pickups = await run((tx) =>
      listPickupOptionsForStore(tx, storeId, registry, secret, [old.id]),
    )
    expect(pickups.groups).toHaveLength(1)
    const wallets = await run((tx) => listWalletCards(tx, storeId, registry, secret))
    expect(wallets.map((w) => w.provider)).toEqual(['delhivery', 'rapidshyp'])
    await run((tx) => cancelStoreShipment(tx, storeId, registry, secret, old.id, 'staff'))
    const [after] = await owner.select().from(shipment).where(eq(shipment.id, old.id))
    expect(after?.status).toBe('cancelled')
  })

  it('every courier off: estimates use the store’s own days and booking says so', async () => {
    const { storeId, variantId } = await seed()
    const orderId = await paidOrder(storeId, variantId, 3001)
    await withStore(app, storeId, async (tx) => {
      await setCourierActive(tx, storeId, registry, 'delhivery', false)
      await setCourierActive(tx, storeId, registry, 'rapidshyp', false)
    })
    const estimate = await withStore(app, storeId, (tx) =>
      tryEstimate(tx, storeId, registry, secret, '560037'),
    )
    expect(estimate).toMatchObject({ serviceable: true })
    await expect(
      withStore(app, storeId, (tx) =>
        bulkBookShipments(tx, storeId, registry, secret, { orderIds: [orderId] }),
      ),
    ).rejects.toThrow('switch one on')
  })
})
