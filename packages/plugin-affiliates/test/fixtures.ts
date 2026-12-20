/** Shared seed for the affiliate flow tests: a store with the app, two products, an affiliate, orders. */
import {
  address,
  type createDb,
  customer,
  fulfillmentOrder,
  fulfillmentOrderLine,
  location,
  order,
  orderLine,
  payment,
  product,
  refund,
  returnRequest,
  returnRequestLine,
  type StoreTx,
  shipment,
  store,
  variant,
  withStore,
} from '@commerce/db'
import type { AppHookContext } from '@commerce/plugins'
import { and, eq, inArray } from 'drizzle-orm'
import { applyAsAffiliate, savePayoutDetails } from '../src/affiliates'
import { commissionForOrder } from '../src/commissions'
import { affiliatesPlugin } from '../src/plugin'
import type { affiliate } from '../src/schema'
import { type AffiliateSettings, defaultAffiliateSettings } from '../src/settings'

type Db = ReturnType<typeof createDb>
type OrderRow = typeof order.$inferSelect
type AffiliateRow = typeof affiliate.$inferSelect
type Hook =
  | 'order.placed'
  | 'order.paid'
  | 'order.delivered'
  | 'order.rto'
  | 'refund.created'
  | 'order.edited'

export const SECRET = 'test-secret-test-secret-test-secret-00'
export const settings: AffiliateSettings = { ...defaultAffiliateSettings, approval: 'auto' }

export type Shop = Awaited<ReturnType<typeof seedShop>>

/** A store with the app installed (no hold, no minimum payout) and two ₹1,180 products. */
export async function seedShop(owner: Db, app: Db) {
  const slug = `s-${Math.random().toString(36).slice(2)}`
  const [s] = await owner
    .insert(store)
    .values({
      slug,
      name: slug,
      apps: {
        installed: ['affiliates'],
        settings: { affiliates: { active: true, holdDays: 0, minPayoutPaise: 0 } },
      },
    })
    .returning()
  if (!s) throw new Error('seed')
  const [p] = await owner
    .insert(product)
    .values({ storeId: s.id, handle: 'kit', title: 'Kit' })
    .returning()
  const variants = await owner
    .insert(variant)
    .values(
      ['Keyboard', 'Mouse'].map((title) => ({
        storeId: s.id,
        productId: p?.id as string,
        title,
        pricePaise: 1180_00,
      })),
    )
    .returning()
  const [loc] = await owner.insert(location).values({ storeId: s.id, name: 'HQ' }).returning()
  const inStore = <T>(fn: (tx: StoreTx) => Promise<T>) => withStore(app, s.id, fn)

  /** Runs the app's own hook, as the worker does. */
  const hook = async (name: Hook, orderId: string) => {
    const ctx = { storeId: s.id, inStore, settingsSecret: SECRET } as unknown as AppHookContext
    const run = affiliatesPlugin.hooks?.[name]
    if (!run) throw new Error(`no ${name} hook`)
    await run(ctx, { orderId } as Parameters<typeof run>[1])
  }
  return {
    owner,
    app,
    storeId: s.id,
    variantIds: variants.map((v) => v.id),
    locationId: loc?.id as string,
    inStore,
    hook,
    commission: (orderId: string) => inStore((tx) => commissionForOrder(tx, orderId)),
  }
}

export async function newCustomer(shop: Shop, email: string | null): Promise<string> {
  const [c] = await shop.owner
    .insert(customer)
    .values({ storeId: shop.storeId, email })
    .returning({ id: customer.id })
  return c?.id as string
}

/**
 * An approved affiliate with their own account and payout details; `customerId: null` is one the
 * merchant added by hand (no account, no details).
 */
export async function newAffiliate(
  shop: Shop,
  over: { email?: string; name?: string; customerId?: null; phone?: string } = {},
): Promise<AffiliateRow> {
  const email = over.email ?? 'asha@example.com'
  const customerId = over.customerId === null ? null : await newCustomer(shop, email)
  return shop.inStore(async (tx) => {
    const a = await applyAsAffiliate(
      tx,
      shop.storeId,
      {
        customerId,
        email,
        phone: over.phone ?? null,
        name: over.name ?? 'Asha K',
        social: '',
        message: '',
        source: customerId ? 'applied' : 'added',
      },
      settings,
      SECRET,
    )
    if (customerId) {
      const upiId = `${email.split('@')[0]}@upi`
      await savePayoutDetails(tx, a.id, { method: 'upi', upiId }, SECRET)
    }
    return a
  })
}

let numbers = 1000

/** An order of one unit per product (₹1,180 each, 18% GST): a ₹100 commission per unit. */
export async function placeOrder(
  shop: Shop,
  units: 1 | 2,
  over: Partial<typeof order.$inferInsert> = {},
): Promise<OrderRow & { lineIds: string[] }> {
  const number = numbers++
  const [a] = await shop.owner
    .insert(address)
    .values({
      storeId: shop.storeId,
      name: 'Buyer',
      line1: `${number} Park Street`,
      city: 'Kolkata',
      stateCode: 'WB',
      pincode: '700016',
      phone: '9000000001',
    })
    .returning()
  const [o] = await shop.owner
    .insert(order)
    .values({
      storeId: shop.storeId,
      number,
      email: `buyer${number}@example.com`,
      shippingAddressId: a?.id,
      status: 'open',
      paymentStatus: 'paid',
      paymentMethod: 'razorpay',
      subtotalPaise: units * 1180_00,
      totalPaise: units * 1180_00,
      ...over,
    })
    .returning()
  if (!o) throw new Error('seed')
  const lines = await shop.owner
    .insert(orderLine)
    .values(
      shop.variantIds.slice(0, units).map((variantId) => ({
        storeId: shop.storeId,
        orderId: o.id,
        variantId,
        quantity: 1,
        fulfilledQuantity: 1,
        unitPricePaise: 1180_00,
        gstRatePercent: 18,
      })),
    )
    .returning({ id: orderLine.id })
  return { ...o, lineIds: lines.map((l) => l.id) }
}

/** A shipment on its way, for one parcel. */
export async function ship(shop: Shop, orderId: string, parcelId: string): Promise<string> {
  const [row] = await shop.owner
    .insert(shipment)
    .values({
      storeId: shop.storeId,
      orderId,
      fulfillmentOrderId: parcelId,
      provider: 'fake',
      waybill: `W${Math.random().toString(36).slice(2)}`,
      status: 'in_transit',
    })
    .returning({ id: shipment.id })
  return row?.id as string
}

/** One parcel with its own shipment per line given. */
export async function shipParcels(shop: Shop, orderId: string, lineIds: string[]) {
  const out: { parcelId: string; shipmentId: string; lineId: string }[] = []
  for (const [i, lineId] of lineIds.entries()) {
    const [fo] = await shop.owner
      .insert(fulfillmentOrder)
      .values({ storeId: shop.storeId, orderId, locationId: shop.locationId, position: i + 1 })
      .returning()
    const parcelId = fo?.id as string
    await shop.owner.insert(fulfillmentOrderLine).values({
      storeId: shop.storeId,
      fulfillmentOrderId: parcelId,
      orderLineId: lineId,
      quantity: 1,
      fulfilledQuantity: 1,
    })
    out.push({ parcelId, shipmentId: await ship(shop, orderId, parcelId), lineId })
  }
  return out
}

let returns = 1

/**
 * A parcel came back undelivered, as core's `recordRtoForShipment` leaves it: the shipment `rto`,
 * the order's status, a received RTO task with the parcel's units; then the app's hook.
 */
export async function rto(
  shop: Shop,
  orderId: string,
  shipmentId: string,
  lineIds: string[],
  fulfillmentStatus: OrderRow['fulfillmentStatus'],
): Promise<string> {
  await shop.owner.update(shipment).set({ status: 'rto' }).where(eq(shipment.id, shipmentId))
  await shop.owner.update(order).set({ fulfillmentStatus }).where(eq(order.id, orderId))
  const [task] = await shop.owner
    .insert(returnRequest)
    .values({
      storeId: shop.storeId,
      orderId,
      number: returns++,
      kind: 'rto',
      status: 'received',
      shipmentId,
      requestedBy: 'system',
    })
    .returning({ id: returnRequest.id })
  const lines = await shop.owner
    .select({ id: orderLine.id, quantity: orderLine.quantity })
    .from(orderLine)
    .where(and(eq(orderLine.orderId, orderId), inArray(orderLine.id, lineIds)))
  await shop.owner.insert(returnRequestLine).values(
    lines.map((l) => ({
      storeId: shop.storeId,
      returnRequestId: task?.id as string,
      orderLineId: l.id,
      quantity: l.quantity,
    })),
  )
  await shop.hook('order.rto', orderId)
  return task?.id as string
}

/** Money back on the order (settling RTO task `rtoId` when given), then the app's refund hook. */
export async function refundOrder(shop: Shop, orderId: string, amountPaise: number, rtoId = '') {
  // An order has one capture; a second refund is made on the same one.
  const [taken] = await shop.owner.select().from(payment).where(eq(payment.orderId, orderId))
  const [made] = taken
    ? []
    : await shop.owner
        .insert(payment)
        .values({
          storeId: shop.storeId,
          orderId,
          provider: 'razorpay',
          providerRef: `pay_${Math.random()}`,
          amountPaise: 5000_00,
          status: 'captured',
        })
        .returning()
  const pay = taken ?? made
  const [r] = await shop.owner
    .insert(refund)
    .values({
      storeId: shop.storeId,
      orderId,
      paymentId: pay?.id as string,
      amountPaise,
      status: 'processed',
    })
    .returning()
  if (rtoId) {
    await shop.owner
      .update(returnRequest)
      .set({ refundIds: [r?.id as string] })
      .where(eq(returnRequest.id, rtoId))
  }
  await shop.hook('refund.created', orderId)
}
