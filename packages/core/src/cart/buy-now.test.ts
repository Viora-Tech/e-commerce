import { cart, createDb, inventoryLevel, product, store, variant, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { OutOfStock } from '../errors'
import { createBuyNowCart } from './buy-now'
import { addToCart, createCart, getCart } from './cart'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

async function seed() {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'W' }).returning()
  if (!s) throw new Error('seed')
  const [p] = await owner
    .insert(product)
    .values({ storeId: s.id, handle: 'pad', title: 'Glasspad', status: 'active' })
    .returning()
  if (!p) throw new Error('seed')
  const [a, b] = await owner
    .insert(variant)
    .values([
      { storeId: s.id, productId: p.id, title: 'Black', pricePaise: 999900 },
      { storeId: s.id, productId: p.id, title: 'White', pricePaise: 499900 },
    ])
    .returning()
  if (!a || !b) throw new Error('seed')
  await owner.insert(inventoryLevel).values([
    { storeId: s.id, variantId: a.id, onHand: 5 },
    { storeId: s.id, variantId: b.id, onHand: 5 },
  ])
  return { storeId: s.id, black: a.id, white: b.id }
}

beforeEach(async () => {
  await resetDb(owner)
})

describe('createBuyNowCart', () => {
  it('holds only the variant bought now, at the picked quantity, and leaves the real cart as it was', async () => {
    const { storeId, black, white } = await seed()
    const result = await withStore(app, storeId, async (tx) => {
      const ctx = { storeId, tx }
      const real = await createCart(ctx)
      await addToCart(ctx, real, white, 2)
      await tx
        .update(cart)
        .set({ tracking: { fbp: 'fb.1.1.1' }, visitorId: 'v1' })
        .where(eq(cart.id, real))
      const before = await getCart(ctx, real)
      const now = await createBuyNowCart(ctx, { variantId: black, quantity: 3, fromCartId: real })
      const [row] = await tx.select().from(cart).where(eq(cart.id, now))
      return {
        real,
        now,
        before,
        after: await getCart(ctx, real),
        bought: await getCart(ctx, now),
        row,
      }
    })
    expect(result.now).not.toBe(result.real)
    expect(result.bought?.lines.map((l) => [l.variantId, l.quantity])).toEqual([[black, 3]])
    expect(result.bought?.status).toBe('open')
    // The shopper's own cart: same lines, same quantities, still open.
    expect(result.after).toEqual(result.before)
    expect(result.after?.lines.map((l) => [l.variantId, l.quantity])).toEqual([[white, 2]])
    // What the order credits comes over from the real cart.
    expect(result.row?.tracking).toEqual({ fbp: 'fb.1.1.1' })
    expect(result.row?.visitorId).toBe('v1')
  })

  it('works with no cart of the shopper’s own', async () => {
    const { storeId, black } = await seed()
    const lines = await withStore(app, storeId, async (tx) => {
      const ctx = { storeId, tx }
      const id = await createBuyNowCart(ctx, { variantId: black, quantity: 1 })
      return (await getCart(ctx, id))?.lines
    })
    expect(lines?.map((l) => [l.variantId, l.quantity])).toEqual([[black, 1]])
  })

  it('refuses a sold-out variant like Add to cart does', async () => {
    const { storeId, black } = await seed()
    await owner.update(inventoryLevel).set({ onHand: 0 }).where(eq(inventoryLevel.variantId, black))
    await withStore(app, storeId, async (tx) => {
      await expect(
        createBuyNowCart({ storeId, tx }, { variantId: black, quantity: 1 }),
      ).rejects.toBeInstanceOf(OutOfStock)
    })
  })
})
