/**
 * Shared stock against the database: the mirror triggers (0289) and every write routed to the
 * source by quantity × pieces (reserve, release, pack, restock, history notes).
 */
import {
  createDb,
  inventoryAdjustment,
  inventoryLevel,
  location,
  product,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { and, desc, eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { StoreContext } from '../context'
import { OutOfStock } from '../errors'
import { releaseCommittedStock, shipCommittedStock } from '../order/committed-stock'
import { releaseReserved, routeAndReserve } from '../order/routing-service'
import { adjustStock, setStock } from './levels'
import { SharedStockError, setStockSource } from './shared-stock'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

/** Speed / 20 holds 10 packs on the shelf; Speed / 40 and Speed / 80 are cut from it. */
async function seed() {
  const [s] = await owner.insert(store).values({ slug: 'waimers', name: 'Waimers' }).returning()
  if (!s) throw new Error('seed')
  const [shop] = await owner
    .insert(location)
    .values({
      storeId: s.id,
      name: 'Shop',
      isDefault: true,
      fulfilsOnlineOrders: true,
      stateCode: 'HR',
      pincode: '122001',
    })
    .returning()
  if (!shop) throw new Error('seed')
  const [p] = await owner
    .insert(product)
    .values({ storeId: s.id, handle: 'skates', title: 'Skates' })
    .returning()
  if (!p) throw new Error('seed')
  const [src, pack40, pack80] = await owner
    .insert(variant)
    .values(
      ['Speed / 20', 'Speed / 40', 'Speed / 80'].map((title, position) => ({
        storeId: s.id,
        productId: p.id,
        title,
        position,
        pricePaise: 50000,
      })),
    )
    .returning()
  if (!src || !pack40 || !pack80) throw new Error('seed')
  await owner.insert(inventoryLevel).values([
    { storeId: s.id, variantId: src.id, locationId: shop.id, onHand: 10 },
    // The pack's own count before it is linked: written off when it starts sharing.
    { storeId: s.id, variantId: pack40.id, locationId: shop.id, onHand: 3 },
    { storeId: s.id, variantId: pack80.id, locationId: shop.id, onHand: 0 },
  ])
  const t = { storeId: s.id, shopId: shop.id, src: src.id, pack40: pack40.id, pack80: pack80.id }
  await inStore(t, async ({ tx }) => {
    await setStockSource(tx, {
      storeId: s.id,
      variantId: pack40.id,
      sourceVariantId: src.id,
      multiplier: 2,
    })
    await setStockSource(tx, {
      storeId: s.id,
      variantId: pack80.id,
      sourceVariantId: src.id,
      multiplier: 4,
    })
  })
  return t
}

type Seeded = Awaited<ReturnType<typeof seed>>

function inStore<T>(t: { storeId: string }, fn: (ctx: StoreContext) => Promise<T>) {
  return withStore(app, t.storeId, (tx) => fn({ tx, storeId: t.storeId }))
}

async function level(variantId: string) {
  const [row] = await owner
    .select({ onHand: inventoryLevel.onHand, reserved: inventoryLevel.reserved })
    .from(inventoryLevel)
    .where(eq(inventoryLevel.variantId, variantId))
  return row
}

const line = (variantId: string, quantity: number, key = variantId) => ({
  key,
  variantId,
  quantity,
  giftCard: false,
  preorder: null,
})

describe('shared stock', () => {
  it('mirrors floor(source available / pieces) on the linked rows', async () => {
    const t = await seed()
    expect(await level(t.src)).toEqual({ onHand: 10, reserved: 0 })
    expect(await level(t.pack40)).toEqual({ onHand: 5, reserved: 0 })
    expect(await level(t.pack80)).toEqual({ onHand: 2, reserved: 0 })
    // The pack's own 3 left the history when it started sharing.
    const [off] = await owner
      .select()
      .from(inventoryAdjustment)
      .where(eq(inventoryAdjustment.variantId, t.pack40))
    expect(off?.delta).toBe(-3)
    expect(off?.note).toBe('Now takes stock from Speed / 20')
  })

  it('reserving a pack holds quantity × pieces on the source, and releasing gives it back', async () => {
    const t = await seed()
    const held = await inStore(t, (ctx) =>
      routeAndReserve(ctx, { lines: [line(t.pack40, 2)], buyerState: 'HR' }),
    )
    expect(held.reserved).toEqual([{ variantId: t.pack40, locationId: t.shopId, quantity: 2 }])
    expect(await level(t.src)).toEqual({ onHand: 10, reserved: 4 })
    expect(await level(t.pack40)).toEqual({ onHand: 3, reserved: 0 })
    expect(await level(t.pack80)).toEqual({ onHand: 1, reserved: 0 })

    await inStore(t, (ctx) => releaseReserved(ctx, held.reserved))
    expect(await level(t.src)).toEqual({ onHand: 10, reserved: 0 })
    expect(await level(t.pack80)).toEqual({ onHand: 2, reserved: 0 })
  })

  it('refuses a pack the source cannot cover, also across two packs in one order', async () => {
    const t = await seed()
    await expect(
      inStore(t, (ctx) => routeAndReserve(ctx, { lines: [line(t.pack80, 3)], buyerState: 'HR' })),
    ).rejects.toBeInstanceOf(OutOfStock)
    // 3 × 2 + 1 × 4 = 10 fits exactly; 3 × 2 + 2 × 4 = 14 does not.
    await inStore(t, (ctx) =>
      routeAndReserve(ctx, { lines: [line(t.pack40, 3), line(t.pack80, 1)], buyerState: 'HR' }),
    )
    expect(await level(t.src)).toEqual({ onHand: 10, reserved: 10 })
    await inStore(t, (ctx) =>
      releaseReserved(ctx, [
        { variantId: t.pack40, locationId: t.shopId, quantity: 3 },
        { variantId: t.pack80, locationId: t.shopId, quantity: 1 },
      ]),
    )
    await expect(
      inStore(t, (ctx) =>
        routeAndReserve(ctx, { lines: [line(t.pack40, 3), line(t.pack80, 2)], buyerState: 'HR' }),
      ),
    ).rejects.toBeInstanceOf(OutOfStock)
    expect(await level(t.src)).toEqual({ onHand: 10, reserved: 0 })
  })

  it('packing, cancelling and restocking a pack move the source, logged against it', async () => {
    const t = await seed()
    await inStore(t, (ctx) =>
      routeAndReserve(ctx, { lines: [line(t.pack40, 2)], buyerState: 'HR' }),
    )
    await inStore(t, (ctx) => shipCommittedStock(ctx, { variantId: t.pack40, quantity: 1 }))
    expect(await level(t.src)).toEqual({ onHand: 8, reserved: 2 })
    await inStore(t, (ctx) => releaseCommittedStock(ctx, { variantId: t.pack40, quantity: 1 }))
    expect(await level(t.src)).toEqual({ onHand: 8, reserved: 0 })
    // A returned pack goes back as its pieces.
    await inStore(t, ({ tx }) =>
      adjustStock(tx, { storeId: t.storeId, variantId: t.pack40, delta: 1, reason: 'returned' }),
    )
    expect(await level(t.src)).toEqual({ onHand: 10, reserved: 0 })
    expect(await level(t.pack40)).toEqual({ onHand: 5, reserved: 0 })

    const history = await owner
      .select({ delta: inventoryAdjustment.delta, note: inventoryAdjustment.note })
      .from(inventoryAdjustment)
      .where(eq(inventoryAdjustment.variantId, t.src))
      .orderBy(desc(inventoryAdjustment.createdAt))
    expect(history).toEqual(
      expect.arrayContaining([
        { delta: -2, note: 'Via Speed / 40, 2 per unit' },
        { delta: 2, note: 'Via Speed / 40, 2 per unit' },
      ]),
    )
  })

  it('a write that reaches a linked row is ignored; "Set to" on a pack changes nothing', async () => {
    const t = await seed()
    await inStore(t, ({ tx }) =>
      tx
        .update(inventoryLevel)
        .set({ onHand: 99, reserved: 7 })
        .where(eq(inventoryLevel.variantId, t.pack40)),
    )
    expect(await level(t.pack40)).toEqual({ onHand: 5, reserved: 0 })
    await inStore(t, ({ tx }) =>
      setStock(tx, { storeId: t.storeId, variantId: t.pack40, onHand: 50, reason: 'correction' }),
    )
    expect(await level(t.src)).toEqual({ onHand: 10, reserved: 0 })
  })

  it('one level only, and unlinking clears the mirror', async () => {
    const t: Seeded = await seed()
    await expect(
      inStore(t, ({ tx }) =>
        setStockSource(tx, {
          storeId: t.storeId,
          variantId: t.pack80,
          sourceVariantId: t.pack40,
          multiplier: 2,
        }),
      ),
    ).rejects.toBeInstanceOf(SharedStockError)
    await expect(
      inStore(t, ({ tx }) =>
        setStockSource(tx, {
          storeId: t.storeId,
          variantId: t.src,
          sourceVariantId: t.pack40,
          multiplier: 2,
        }),
      ),
    ).rejects.toBeInstanceOf(SharedStockError)
    const result = await inStore(t, ({ tx }) =>
      setStockSource(tx, {
        storeId: t.storeId,
        variantId: t.pack80,
        sourceVariantId: null,
        multiplier: 1,
      }),
    )
    expect(result.available).toBe(0)
    const [row] = await owner
      .select({ onHand: inventoryLevel.onHand })
      .from(inventoryLevel)
      .where(and(eq(inventoryLevel.variantId, t.pack80), eq(inventoryLevel.locationId, t.shopId)))
    expect(row?.onHand).toBe(0)
  })
})
