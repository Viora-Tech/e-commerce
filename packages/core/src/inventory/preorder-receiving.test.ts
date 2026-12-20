/**
 * SOURCE OF TRUTH: pre-orders against stock that arrives later (owner, 20 Dec 2026): 5 pre-orders
 * at 0 stock read as 5 short, and an inbound shipment marked delivered fills them by itself.
 */
import {
  createDb,
  inventoryAdjustment,
  inventoryLevel,
  location,
  product,
  purchaseOrderLine,
  type StoreTx,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { updateProduct } from '../catalog/products'
import type { StoreContext } from '../context'
import { routeAndReserve } from '../order/routing-service'
import {
  attachPurchaseOrder,
  receiveInboundShipment,
  saveInboundShipment,
} from './inbound-shipments'
import { savePurchaseOrder } from './purchase-orders'
import { receivePurchaseOrder } from './receiving'
import { setBundleComponents } from './shared-stock'
import { availableOf } from './stock'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

async function seed() {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'W' }).returning()
  const [shop] = await owner
    .insert(location)
    .values({
      storeId: s?.id as string,
      name: 'Shop',
      isDefault: true,
      fulfilsOnlineOrders: true,
      stateCode: 'HR',
      pincode: '122001',
    })
    .returning()
  if (!s || !shop) throw new Error('seed')
  const [p] = await owner
    .insert(product)
    .values({ storeId: s.id, title: 'Pad', handle: 'pad' })
    .returning()
  const addVariant = async (title: string) => {
    const [v] = await owner
      .insert(variant)
      .values({ storeId: s.id, productId: p?.id as string, title, pricePaise: 500_000 })
      .returning()
    await owner
      .insert(inventoryLevel)
      .values({ storeId: s.id, variantId: v?.id as string, locationId: shop.id, onHand: 0 })
    return v?.id as string
  }
  const run = <T>(fn: (tx: StoreTx) => Promise<T>) => withStore(app, s.id, fn)
  const preorder = (variantId: string, quantity: number) =>
    run((tx) =>
      routeAndReserve({ tx, storeId: s.id } as StoreContext, {
        lines: [
          {
            key: variantId,
            variantId,
            quantity,
            giftCard: false,
            preorder: { enabled: true, limit: null },
          },
        ],
        buyerState: 'HR',
      }),
    )
  const buy = (variantId: string, quantity: number) =>
    run((tx) =>
      savePurchaseOrder(tx, s.id, {
        supplierName: 'Shenzhen Pads',
        locationId: shop.id,
        currency: 'INR',
        fxRate: '1',
        markOrdered: true,
        lines: [{ variantId, quantity, unitPriceMinor: 10_000 }],
      }),
    )
  const stockOf = async (variantId: string) => {
    const [l] = await owner
      .select({ onHand: inventoryLevel.onHand, reserved: inventoryLevel.reserved })
      .from(inventoryLevel)
      .where(eq(inventoryLevel.variantId, variantId))
    if (!l) throw new Error('no level')
    return { ...l, available: availableOf(l) }
  }
  const history = (variantId: string) =>
    owner
      .select({ delta: inventoryAdjustment.delta })
      .from(inventoryAdjustment)
      .where(eq(inventoryAdjustment.variantId, variantId))
  return {
    storeId: s.id,
    productId: p?.id as string,
    addVariant,
    run,
    preorder,
    buy,
    stockOf,
    history,
  }
}

describe('pre-orders and the stock that comes for them', () => {
  it('5 pre-orders at 0 stock read -5; an inbound shipment of 10 leaves 5 to sell', async () => {
    const t = await seed()
    const pad = await t.addVariant('L')
    for (let i = 0; i < 5; i++) await t.preorder(pad, 1)
    expect(await t.stockOf(pad)).toEqual({ onHand: 0, reserved: 5, available: -5 })

    const po = await t.buy(pad, 10)
    const ship = await t.run((tx) => saveInboundShipment(tx, t.storeId, { status: 'in_transit' }))
    await t.run((tx) => attachPurchaseOrder(tx, t.storeId, ship, po))
    const done = await t.run((tx) => receiveInboundShipment(tx, t.storeId, ship))
    expect(done).toEqual({ orders: 1, units: 10, promised: 5 })
    expect(await t.stockOf(pad)).toEqual({ onHand: 10, reserved: 5, available: 5 })
  })

  it('a part delivery of 3 leaves 2 orders waiting, and all 3 were promised', async () => {
    const t = await seed()
    const pad = await t.addVariant('L')
    await t.preorder(pad, 5)
    const po = await t.buy(pad, 10)
    const [line] = await owner
      .select({ id: purchaseOrderLine.id })
      .from(purchaseOrderLine)
      .where(eq(purchaseOrderLine.purchaseOrderId, po))
    const got = await t.run((tx) =>
      receivePurchaseOrder(tx, t.storeId, {
        id: po,
        receipts: [{ lineId: line?.id as string, accepted: 3, rejected: 0 }],
      }),
    )
    expect(got).toMatchObject({ units: 3, promised: 3 })
    expect(await t.stockOf(pad)).toEqual({ onHand: 3, reserved: 5, available: -2 })
  })

  it('a bundle pre-ordered holds its item, and sells again from what is left', async () => {
    const t = await seed()
    const pad = await t.addVariant('L')
    const pair = await t.addVariant('Pair')
    await t.run((tx) =>
      setBundleComponents(tx, {
        storeId: t.storeId,
        variantId: pair,
        components: [{ variantId: pad, quantity: 2 }],
      }),
    )
    await t.preorder(pair, 2)
    expect((await t.stockOf(pad)).available).toBe(-4)
    const po = await t.buy(pad, 10)
    const ship = await t.run((tx) => saveInboundShipment(tx, t.storeId, { status: 'cleared' }))
    await t.run((tx) => attachPurchaseOrder(tx, t.storeId, ship, po))
    const done = await t.run((tx) => receiveInboundShipment(tx, t.storeId, ship))
    expect(done.promised).toBe(4)
    expect((await t.stockOf(pad)).available).toBe(6)
    expect((await t.stockOf(pair)).available).toBe(3)
  })

  it("a product save moves on hand by the merchant's change, keeping sales made meanwhile", async () => {
    const t = await seed()
    const pad = await t.addVariant('Default')
    const pair = await t.addVariant('Pair')
    await t.run((tx) =>
      setBundleComponents(tx, {
        storeId: t.storeId,
        variantId: pair,
        components: [{ variantId: pad, quantity: 2 }],
      }),
    )
    // The page opened at on hand 10, 5 held, available 5; then 2 more sold and shipped.
    await owner
      .update(inventoryLevel)
      .set({ onHand: 8, reserved: 5 })
      .where(eq(inventoryLevel.variantId, pad))
    const save = (pads: number | undefined, pairs?: number) =>
      t.run((tx) =>
        updateProduct(tx, t.storeId, t.productId, {
          title: 'Pad',
          status: 'active',
          tags: [],
          inventoryReason: 'correction',
          options: [{ name: 'Pack', values: [{ value: 'One' }, { value: 'Pair' }] }],
          variants: [
            { id: pad, optionValues: ['One'], pricePaise: 1, stockDelta: pads },
            { id: pair, optionValues: ['Pair'], pricePaise: 1, stockDelta: pairs },
          ],
        }),
      )
    await save(undefined)
    expect(await t.history(pad)).toEqual([])
    // Typed 8 over the 5 they saw: 3 more, on top of what is there now.
    await save(3)
    expect(await t.stockOf(pad)).toEqual({ onHand: 11, reserved: 5, available: 6 })
    expect(await t.history(pad)).toEqual([{ delta: 3 }])
    // A bundle's number mirrors its items: changing it on the form moves nothing.
    await save(undefined, 4)
    expect(await t.stockOf(pad)).toEqual({ onHand: 11, reserved: 5, available: 6 })
    // Below what is on the shelf is still refused.
    await expect(save(-12)).rejects.toMatchObject({ code: 'NEGATIVE_STOCK' })
  })
})
