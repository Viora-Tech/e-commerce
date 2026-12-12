/** Bulk Create shipment on an abroad order whose checkout saved a courier pick (ShipGlobal's
 *  "Calculated by courier" rate, `order.shipping.courier`): it books the service the shopper
 *  chose and saves its quote as the courier charge, as the single-order Create shipment does.
 *  An order without a pick books exactly as before. */
import {
  address,
  createDb,
  inventoryLevel,
  location,
  type OrderShippingSnapshot,
  order,
  orderLine,
  product,
  shipment,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import {
  type CreateShipmentInput,
  type CreateShipmentResult,
  FakeShippingProvider,
  fakeShippingFactory,
  ShippingRegistry,
} from '@commerce/shipping'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { bulkBookShipments } from '../src/services/shipments-workspace.service'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const secret = 'test-settings-secret'

/** What each booking asked the courier for, by order number. */
const asked = new Map<number, CreateShipmentInput>()

/** A courier that, like ShipGlobal, answers a booking with no charge of its own. */
class NoChargeCourier extends FakeShippingProvider {
  override async createShipment(input: CreateShipmentInput): Promise<CreateShipmentResult> {
    asked.set(input.orderNumber, input)
    const { chargePaise: _ignored, ...rest } = await super.createShipment(input)
    return rest
  }
}

let clock = Date.now()
const registry = new ShippingRegistry().register({
  ...fakeShippingFactory,
  create: () => new NoChargeCourier(() => (clock += 7919)),
})

beforeEach(async () => {
  asked.clear()
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const snapshot = (over: Partial<OrderShippingSnapshot> = {}): OrderShippingSnapshot => ({
  rateId: 'r1',
  rateName: 'Standard',
  zoneId: 'z1',
  zoneName: 'Zone',
  listPricePaise: 250000,
  pricePaise: 250000,
  codSurchargePaise: null,
  minTransitDays: 5,
  maxTransitDays: 9,
  ...over,
})

async function seed() {
  const [s] = await owner
    .insert(store)
    .values({
      slug: 'w',
      name: 'Waimers',
      shipping: {
        enabled: ['fake'],
        policy: {
          originPincode: '131028',
          warehouse: { name: 'HQ', line1: 'Plot 4', city: 'Sonipat', state: 'HR', phone: '9' },
        },
      },
    })
    .returning()
  if (!s) throw new Error('seed')
  await owner
    .insert(location)
    .values({ storeId: s.id, name: 'Sonipat', isDefault: true, fulfilsOnlineOrders: true })
  const [p] = await owner
    .insert(product)
    .values({ storeId: s.id, handle: 'pad', title: 'Glasspad', status: 'active' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({
      storeId: s.id,
      productId: p?.id as string,
      title: 'Black',
      pricePaise: 100000,
      weightGrams: 400,
    })
    .returning()
  if (!v) throw new Error('seed')
  await owner.insert(inventoryLevel).values({ storeId: s.id, variantId: v.id, onHand: 10 })
  return { storeId: s.id, variantId: v.id }
}

async function paidOrder(
  storeId: string,
  variantId: string,
  number: number,
  shipping: OrderShippingSnapshot,
) {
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
      shippingAddressId: a?.id,
      shipping,
    })
    .returning()
  if (!o) throw new Error('seed')
  await owner.insert(orderLine).values({
    storeId,
    orderId: o.id,
    variantId,
    title: 'Glasspad',
    variantTitle: 'Black',
    quantity: 1,
    unitPricePaise: 100000,
  })
  return o.id
}

const shipmentOf = async (orderId: string) => {
  const rows = await owner.select().from(shipment).where(eq(shipment.orderId, orderId))
  expect(rows).toHaveLength(1)
  return rows[0] as (typeof rows)[0]
}

describe('bulk booking an order with a checkout courier pick', () => {
  it('books the picked service with its quote as the charge; an order without one is unchanged', async () => {
    const { storeId, variantId } = await seed()
    const picked = await paidOrder(
      storeId,
      variantId,
      3001,
      snapshot({
        courier: {
          appId: 'fake',
          serviceId: 'UPS Saver',
          serviceLabel: 'UPS Saver',
          carrier: 'UPS',
          courierCostPaise: 182000,
          handlingFeePaise: 5000,
        },
      }),
    )
    const plain = await paidOrder(storeId, variantId, 3002, snapshot())

    const results = await withStore(app, storeId, (tx) =>
      bulkBookShipments(tx, storeId, registry, secret, { orderIds: [picked, plain] }),
    )
    expect(results.map((r) => [r.orderId, r.ok])).toEqual([
      [picked, true],
      [plain, true],
    ])

    // The service the shopper paid for went to the courier, and its quote is the charge.
    expect(asked.get(3001)?.serviceId).toBe('UPS Saver')
    const withPick = await shipmentOf(picked)
    expect(withPick.courierChargePaise).toBe(182000)
    expect(withPick.serviceLabel).toBe('UPS Saver')

    // No pick: the courier's default service and no charge, as before.
    expect(asked.get(3002)?.serviceId).toBeUndefined()
    expect((await shipmentOf(plain)).courierChargePaise).toBeNull()
  })

  it("the Edit popup's quote for the order beats the checkout quote", async () => {
    const { storeId, variantId } = await seed()
    const picked = await paidOrder(
      storeId,
      variantId,
      3003,
      snapshot({
        courier: {
          appId: 'fake',
          serviceId: 'DHL Express',
          serviceLabel: 'DHL Express',
          carrier: 'DHL',
          courierCostPaise: 210000,
          handlingFeePaise: 0,
        },
      }),
    )
    const results = await withStore(app, storeId, (tx) =>
      bulkBookShipments(tx, storeId, registry, secret, {
        orderIds: [picked],
        perOrder: { [picked]: { weightGrams: 900, quotedChargePaise: 230000 } },
      }),
    )
    expect(results[0]?.ok).toBe(true)
    expect(asked.get(3003)?.serviceId).toBe('DHL Express')
    expect((await shipmentOf(picked)).courierChargePaise).toBe(230000)
  })
})
