/** The phone app's two product actions over the API: a new name (with automatic collections
 *  following it) and Delete, which archives a product that has orders. */
import { createMerchantAuth } from '@commerce/auth'
import {
  collection,
  collectionProduct,
  createDb,
  order,
  orderLine,
  product,
  store,
  variant,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { call } from '@orpc/server'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { ApiContext } from '../src/context'
import { appRouter } from '../src/routers/_app'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const sent: { otp: string }[] = []
const auth = createMerchantAuth({
  db: app,
  baseURL: 'http://localhost:3200',
  secret: 'test-secret-test-secret-test-secret-1234',
  sendOtp: async (m) => {
    sent.push(m)
  },
})

async function merchant(email: string, slug: string) {
  await auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } })
  const res = await auth.api.signInEmailOTP({
    body: { email, otp: sent.at(-1)?.otp as string },
    asResponse: true,
  })
  const headers = new Headers({ cookie: res.headers.get('set-cookie') ?? '' })
  const org = await auth.api.createOrganization({ headers, body: { name: slug, slug } })
  await auth.api.setActiveOrganization({ headers, body: { organizationId: org?.id as string } })
  const [s] = await owner
    .insert(store)
    .values({ slug, name: slug, organizationId: org?.id as string })
    .returning()
  return {
    ctx: { db: app, auth, headers, notifications: { add: async () => undefined } } as ApiContext,
    storeId: s?.id as string,
  }
}

async function seedProduct(storeId: string, title: string, handle: string) {
  const [p] = await owner
    .insert(product)
    .values({ storeId, title, handle, status: 'active' })
    .returning()
  const [v] = await owner
    .insert(variant)
    .values({ storeId, productId: p?.id as string, title: 'Default', pricePaise: 99_900 })
    .returning()
  return { id: p?.id as string, variantId: v?.id as string }
}

beforeEach(async () => {
  await resetDb(owner)
  sent.length = 0
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

describe('rename from the app', () => {
  it('changes only the name, and an automatic collection follows the new name', async () => {
    const m = await merchant('rename@example.com', 'rename-a')
    const p = await seedProduct(m.storeId, 'Glass pad', 'glass-pad')
    const [c] = await owner
      .insert(collection)
      .values({
        storeId: m.storeId,
        handle: 'mice',
        title: 'Mice',
        kind: 'automatic',
        rules: { match: 'all', conditions: [{ field: 'title', op: 'contains', value: 'mouse' }] },
      })
      .returning()

    const row = await call(
      appRouter.products.update,
      { id: p.id, title: 'Wireless mouse' },
      { context: m.ctx },
    )

    expect(row?.title).toBe('Wireless mouse')
    expect(row?.handle).toBe('glass-pad')
    expect(row?.status).toBe('active')
    const members = await owner
      .select({ productId: collectionProduct.productId })
      .from(collectionProduct)
      .where(eq(collectionProduct.collectionId, c?.id as string))
    expect(members.map((r) => r.productId)).toEqual([p.id])
  })

  it('refuses an empty name', async () => {
    const m = await merchant('empty@example.com', 'rename-b')
    const p = await seedProduct(m.storeId, 'Pad', 'pad')
    await expect(
      call(appRouter.products.update, { id: p.id, title: '   ' }, { context: m.ctx }),
    ).rejects.toThrow()
  })

  it('answers a clear conflict for a handle another product has, and keeps its own (#1913)', async () => {
    const m = await merchant('handle@example.com', 'rename-c')
    const other = await merchant('handle-other@example.com', 'rename-d')
    await seedProduct(m.storeId, 'Glass pad', 'glass-pad')
    const p = await seedProduct(m.storeId, 'Cloth pad', 'cloth-pad')
    // The same handle in another store is not a clash.
    await seedProduct(other.storeId, 'Speed pad', 'speed-pad')

    const err = await call(
      appRouter.products.update,
      { id: p.id, handle: 'glass-pad' },
      { context: m.ctx },
    ).catch((e: unknown) => e)
    expect(err).toMatchObject({
      code: 'CONFLICT',
      message: 'Another product already uses this handle.',
    })
    expect(String((err as Error).message)).not.toMatch(/failed query|update "product"/i)

    // Saving its own handle again, or a handle free in this store, still works.
    const same = await call(
      appRouter.products.update,
      { id: p.id, handle: 'cloth-pad', title: 'Cloth pad XL' },
      { context: m.ctx },
    )
    expect(same?.title).toBe('Cloth pad XL')
    const moved = await call(
      appRouter.products.update,
      { id: p.id, handle: 'speed-pad' },
      { context: m.ctx },
    )
    expect(moved?.handle).toBe('speed-pad')
  })
})

describe('delete from the app', () => {
  it('deletes a product nobody ordered and archives one with an order', async () => {
    const m = await merchant('delete@example.com', 'delete-a')
    const fresh = await seedProduct(m.storeId, 'Spare pad', 'spare-pad')
    const sold = await seedProduct(m.storeId, 'Sold pad', 'sold-pad')
    const [o] = await owner
      .insert(order)
      .values({ storeId: m.storeId, number: 1, subtotalPaise: 1, totalPaise: 1 })
      .returning()
    await owner.insert(orderLine).values({
      storeId: m.storeId,
      orderId: o?.id as string,
      variantId: sold.variantId,
      quantity: 1,
      unitPricePaise: 1,
    })

    const gone = await call(appRouter.products.delete, { id: fresh.id }, { context: m.ctx })
    const kept = await call(appRouter.products.delete, { id: sold.id }, { context: m.ctx })

    expect(gone.outcome).toBe('deleted')
    expect(kept.outcome).toBe('archived')
    const rows = await owner.select({ id: product.id, status: product.status }).from(product)
    expect(rows).toEqual([{ id: sold.id, status: 'archived' }])
    expect(await call(appRouter.products.get, { id: fresh.id }, { context: m.ctx })).toBeNull()
  })
})
