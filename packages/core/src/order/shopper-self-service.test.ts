/** SOURCE OF TRUTH: shopper self-service tests — the guards (off, shipped, booked, pre-order, already asked), a cash on delivery cancel, a paid order's cancel request, and the address change's tax, COD and zone checks */
import {
  address,
  createDb,
  fulfillmentOrder,
  order,
  orderLine,
  orderNote,
  outboxEvent,
  product,
  shipment,
  shippingZone,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  CANCEL_REQUEST_PREFIX,
  cancelOrderByShopper,
  changeOrderAddressByShopper,
  type SelfServiceFacts,
  SelfServiceRefused,
  selfServiceState,
  shopperOrderActions,
} from './shopper-self-service'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

const ON = { cancel: true, changeAddress: true }

type Seed = {
  method?: 'cod' | 'razorpay'
  paid?: boolean
  preorder?: boolean
  selfService?: { cancel: boolean; changeAddress: boolean }
  blockedPincodes?: string[]
}

/** A Delhi order for 2 units, with its address and the store's switches. */
async function seed(opts: Seed = {}) {
  const [s] = await owner
    .insert(store)
    .values({
      slug: 'waimers',
      name: 'Waimers',
      returns: { selfService: opts.selfService ?? ON },
      preferences: { checkout: { cod: { blockedPincodes: opts.blockedPincodes ?? [] } } },
    })
    .returning()
  if (!s) throw new Error('seed')
  const [p] = await owner
    .insert(product)
    .values({ storeId: s.id, handle: 'pad', title: 'Pad' })
    .returning()
  if (!p) throw new Error('seed')
  const [v] = await owner
    .insert(variant)
    .values({ storeId: s.id, productId: p.id, title: 'Default', pricePaise: 100000 })
    .returning()
  if (!v) throw new Error('seed')
  const [a] = await owner
    .insert(address)
    .values({
      storeId: s.id,
      name: 'Asha',
      line1: '12 Main Road',
      city: 'New Delhi',
      stateCode: 'DL',
      pincode: '110001',
      phone: '9876543210',
    })
    .returning()
  if (!a) throw new Error('seed')
  const [o] = await owner
    .insert(order)
    .values({
      storeId: s.id,
      number: 7,
      status: 'open',
      email: 'asha@example.com',
      phone: '9876543210',
      paymentMethod: opts.method ?? 'cod',
      paymentStatus: opts.paid ? 'paid' : 'unpaid',
      checkoutPaidAt: opts.paid ? new Date() : null,
      subtotalPaise: 200000,
      totalPaise: 200000,
      shippingAddressId: a.id,
    })
    .returning()
  if (!o) throw new Error('seed')
  await owner.insert(orderLine).values({
    storeId: s.id,
    orderId: o.id,
    variantId: v.id,
    title: 'Pad',
    quantity: 2,
    unitPricePaise: 100000,
    preorder: opts.preorder ?? false,
  })
  return { storeId: s.id, orderId: o.id }
}

const run = <T>(storeId: string, fn: (ctx: { storeId: string; tx: never }) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx: tx as never }))

const events = async (type: string) =>
  (await owner.select().from(outboxEvent)).filter((e) => e.type === type)

const facts = (f: Partial<SelfServiceFacts> = {}): SelfServiceFacts => ({
  status: 'open',
  fulfillmentStatus: 'unfulfilled',
  paymentStatus: 'unpaid',
  importedFrom: null,
  shipmentBooked: false,
  preorder: false,
  cancelRequested: false,
  abroad: false,
  ...f,
})

describe('selfServiceState (pure guards)', () => {
  it('is off unless the store turned each switch on', () => {
    const s = selfServiceState(facts(), { cancel: false, changeAddress: false })
    expect(s.cancel.why).toBe('off')
    expect(s.address.why).toBe('off')
  })

  it('refuses packed, part packed and booked orders', () => {
    expect(selfServiceState(facts({ fulfillmentStatus: 'fulfilled' }), ON).cancel.why).toBe(
      'shipped',
    )
    expect(
      selfServiceState(facts({ fulfillmentStatus: 'partially_fulfilled' }), ON).cancel.why,
    ).toBe('shipped')
    expect(selfServiceState(facts({ shipmentBooked: true }), ON).address.why).toBe('shipped')
  })

  it('keeps pre-orders, closed and imported orders with staff', () => {
    expect(selfServiceState(facts({ preorder: true }), ON).cancel.why).toBe('preorder')
    expect(selfServiceState(facts({ status: 'cancelled' }), ON).cancel.why).toBe('closed')
    expect(selfServiceState(facts({ importedFrom: 'shopify' }), ON).address.why).toBe('closed')
  })

  it('cancels unpaid at once and asks staff for a paid order', () => {
    expect(selfServiceState(facts(), ON).cancel).toEqual({ why: 'ok', mode: 'now' })
    expect(selfServiceState(facts({ paymentStatus: 'paid' }), ON).cancel).toEqual({
      why: 'ok',
      mode: 'request',
    })
    expect(selfServiceState(facts({ paymentStatus: 'authorized' }), ON).cancel.mode).toBe('request')
  })

  it('shows a request already made, and abroad addresses stay with the store', () => {
    expect(selfServiceState(facts({ cancelRequested: true }), ON).cancel.why).toBe('requested')
    expect(selfServiceState(facts({ abroad: true }), ON).address.why).toBe('abroad')
  })
})

describe('cancelOrderByShopper', () => {
  it('cancels a cash on delivery order straight away, restocks and tells everyone', async () => {
    const { storeId, orderId } = await seed({ method: 'cod' })
    const r = await run(storeId, (ctx) =>
      cancelOrderByShopper(ctx, { orderId, reason: 'changed_mind' }),
    )
    expect(r.kind).toBe('cancelled')
    const [o] = await owner.select().from(order).where(eq(order.id, orderId))
    expect(o?.status).toBe('cancelled')
    expect(o?.cancelReason).toBe('customer')
    expect(await events('order.cancel_notice')).toHaveLength(1)
    expect(await events('order.customer_request')).toHaveLength(1)
    const notes = await owner.select().from(orderNote).where(eq(orderNote.orderId, orderId))
    expect(notes.some((n) => n.body.includes('Changed my mind'))).toBe(true)
  })

  it('turns a paid order into a request: nothing refunded, parcels held, staff told', async () => {
    const { storeId, orderId } = await seed({ method: 'razorpay', paid: true })
    const r = await run(storeId, (ctx) =>
      cancelOrderByShopper(ctx, { orderId, reason: 'found_cheaper', note: 'Sorry' }),
    )
    expect(r.kind).toBe('requested')
    const [o] = await owner.select().from(order).where(eq(order.id, orderId))
    expect(o?.status).toBe('open')
    const parcels = await owner
      .select()
      .from(fulfillmentOrder)
      .where(eq(fulfillmentOrder.orderId, orderId))
    expect(parcels.length).toBeGreaterThan(0)
    expect(parcels.every((p) => p.heldAt && p.holdCode === 'customer_request')).toBe(true)
    expect(parcels[0]?.holdReason?.startsWith(CANCEL_REQUEST_PREFIX)).toBe(true)
    expect(await events('order.customer_request')).toHaveLength(1)
    const state = await run(storeId, (ctx) => shopperOrderActions(ctx, orderId))
    expect(state?.cancel.why).toBe('requested')
    // A second tap changes nothing.
    await expect(
      run(storeId, (ctx) => cancelOrderByShopper(ctx, { orderId, reason: 'other' })),
    ).rejects.toBeInstanceOf(SelfServiceRefused)
  })

  it('refuses once a courier is booked, even if the page still showed the button', async () => {
    const { storeId, orderId } = await seed({ method: 'cod' })
    await owner
      .insert(shipment)
      .values({ storeId, orderId, provider: 'delhivery', waybill: 'AWB1', status: 'created' })
    await expect(
      run(storeId, (ctx) => cancelOrderByShopper(ctx, { orderId, reason: 'other' })),
    ).rejects.toMatchObject({ why: 'shipped' })
    const [o] = await owner.select().from(order).where(eq(order.id, orderId))
    expect(o?.status).toBe('open')
  })

  it('refuses a pre-order and a store with the switch off', async () => {
    const pre = await seed({ preorder: true })
    await expect(
      run(pre.storeId, (ctx) =>
        cancelOrderByShopper(ctx, { orderId: pre.orderId, reason: 'other' }),
      ),
    ).rejects.toMatchObject({ why: 'preorder' })
    await resetDb(owner)
    const off = await seed({ selfService: { cancel: false, changeAddress: false } })
    await expect(
      run(off.storeId, (ctx) =>
        cancelOrderByShopper(ctx, { orderId: off.orderId, reason: 'other' }),
      ),
    ).rejects.toMatchObject({ why: 'off' })
  })
})

describe('changeOrderAddressByShopper', () => {
  const to = (orderId: string, over: Partial<{ stateCode: string; pincode: string }> = {}) => ({
    orderId,
    name: 'Asha K',
    phone: '9876543210',
    line1: '4 New Street',
    city: 'New Delhi',
    stateCode: 'DL',
    pincode: '110002',
    ...over,
  })

  it('moves the order to a new snapshot in the same zone and logs it', async () => {
    const { storeId, orderId } = await seed()
    const r = await run(storeId, (ctx) => changeOrderAddressByShopper(ctx, to(orderId)))
    expect(r.changed).toBe(true)
    const [o] = await owner.select().from(order).where(eq(order.id, orderId))
    const [a] = await owner
      .select()
      .from(address)
      .where(eq(address.id, o?.shippingAddressId ?? ''))
    expect(a?.line1).toBe('4 New Street')
    expect(a?.pincode).toBe('110002')
    expect(await events('order.customer_request')).toHaveLength(1)
  })

  it('refuses another state (the tax would change)', async () => {
    const { storeId, orderId } = await seed()
    await expect(
      run(storeId, (ctx) =>
        changeOrderAddressByShopper(ctx, to(orderId, { stateCode: 'KA', pincode: '560001' })),
      ),
    ).rejects.toMatchObject({ why: 'tax_changes' })
  })

  it('refuses a PIN code blocked for cash on delivery', async () => {
    const { storeId, orderId } = await seed({ blockedPincodes: ['110002'] })
    await expect(
      run(storeId, (ctx) => changeOrderAddressByShopper(ctx, to(orderId))),
    ).rejects.toMatchObject({ why: 'unserviceable' })
  })

  it('refuses a PIN code in another shipping zone (the price would change)', async () => {
    const { storeId, orderId } = await seed()
    await owner.insert(shippingZone).values([
      { storeId, name: 'Delhi', stateCodes: ['DL'], position: 0 },
      {
        storeId,
        name: 'East Delhi',
        pincodeRules: [{ pattern: '110092', mode: 'include' }],
        position: 1,
      },
    ])
    await expect(
      run(storeId, (ctx) => changeOrderAddressByShopper(ctx, to(orderId, { pincode: '110092' }))),
    ).rejects.toMatchObject({ why: 'price_changes' })
    const ok = await run(storeId, (ctx) => changeOrderAddressByShopper(ctx, to(orderId)))
    expect(ok.changed).toBe(true)
  })

  it('refuses once the order is packed', async () => {
    const { storeId, orderId } = await seed()
    await owner.update(order).set({ fulfillmentStatus: 'fulfilled' }).where(eq(order.id, orderId))
    await expect(
      run(storeId, (ctx) => changeOrderAddressByShopper(ctx, to(orderId))),
    ).rejects.toMatchObject({ why: 'shipped' })
  })
})
