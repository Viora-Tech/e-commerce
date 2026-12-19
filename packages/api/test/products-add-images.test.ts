/** `products.addImages`: uploaded photos go to the end of a product's gallery, all or none, once. */
import { createMerchantAuth } from '@commerce/auth'
import { createProduct, loadVariantMedia, PRODUCT_MEDIA_MAX, permissions } from '@commerce/core'
import {
  createDb,
  media,
  outboxEvent,
  productMedia,
  role,
  rolePermission,
  store,
  storeMember,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { call } from '@orpc/server'
import { and, asc, eq } from 'drizzle-orm'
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

async function merchant(slug: string) {
  const email = `${slug}@example.com`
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

async function seedMedia(storeId: string, n: number, status: 'ready' | 'pending' = 'ready') {
  const rows = await owner
    .insert(media)
    .values(
      Array.from({ length: n }, (_, i) => ({
        storeId,
        url: `https://cdn.test/${storeId}/${status}-${i}.jpg`,
        contentType: 'image/jpeg',
        status,
      })),
    )
    .returning({ id: media.id })
  return rows.map((r) => r.id)
}

/** A product whose Black variant has photos of its own and whose White variant has none. */
function seedProduct(storeId: string, gallery: string[], black: string[]) {
  return withStore(app, storeId, (tx) =>
    createProduct(tx, storeId, {
      title: 'Glasspad',
      status: 'active',
      mediaIds: gallery,
      options: [{ name: 'Colour', values: [{ value: 'Black' }, { value: 'White' }] }],
      variants: [
        { optionValues: ['Black'], pricePaise: 1000, mediaIds: black },
        { optionValues: ['White'], pricePaise: 1000 },
      ],
    }),
  )
}

function galleryOf(productId: string) {
  return owner
    .select({ mediaId: productMedia.mediaId, position: productMedia.position })
    .from(productMedia)
    .where(eq(productMedia.productId, productId))
    .orderBy(asc(productMedia.position))
}

/** Every variant's main photo and own photos. */
async function variantsOf(storeId: string, productId: string) {
  return withStore(app, storeId, async (tx) => {
    const rows = await tx
      .select({ id: variant.id, title: variant.title, main: variant.mediaId })
      .from(variant)
      .where(eq(variant.productId, productId))
      .orderBy(asc(variant.position))
    const own = await loadVariantMedia(
      tx,
      rows.map((r) => r.id),
    )
    return rows.map((r) => ({ title: r.title, main: r.main, own: own.get(r.id) }))
  })
}

function changeEvents(storeId: string) {
  return owner
    .select({ payload: outboxEvent.payload })
    .from(outboxEvent)
    .where(and(eq(outboxEvent.storeId, storeId), eq(outboxEvent.type, 'catalog.products_changed')))
}

beforeEach(async () => {
  await resetDb(owner)
  sent.length = 0
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

describe('products.addImages', () => {
  it('puts photos after the others in one call and leaves every variant as it was', async () => {
    const { ctx, storeId } = await merchant('a')
    const [p1, p2, n1, n2] = (await seedMedia(storeId, 4)) as [string, string, string, string]
    const productId = await seedProduct(storeId, [p1, p2], [p2])
    const events = (await changeEvents(storeId)).length

    const out = await call(
      appRouter.products.addImages,
      { id: productId, mediaIds: [n1, n2] },
      { context: ctx },
    )
    expect(out).toEqual({ productId, added: [n1, n2] })
    expect(await galleryOf(productId)).toEqual(
      [p1, p2, n1, n2].map((mediaId, position) => ({ mediaId, position })),
    )
    expect(await variantsOf(storeId, productId)).toEqual([
      { title: 'Black', main: p2, own: [p2] },
      { title: 'White', main: null, own: [] },
    ])
    // Apps that keep a copy of the catalogue hear of it, as with setVariantImages.
    expect((await changeEvents(storeId)).length).toBe(events + 1)
  })

  it('adds nothing at all when one of the photos cannot be used', async () => {
    const { ctx, storeId } = await merchant('a')
    const other = await merchant('b')
    const [p1, good] = (await seedMedia(storeId, 2)) as [string, string]
    const [unfinished] = (await seedMedia(storeId, 1, 'pending')) as [string]
    const [foreign] = (await seedMedia(other.storeId, 1)) as [string]
    const productId = await seedProduct(storeId, [p1], [])
    for (const bad of [unfinished, foreign]) {
      await expect(
        call(
          appRouter.products.addImages,
          { id: productId, mediaIds: [good, bad] },
          { context: ctx },
        ),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }
    expect((await galleryOf(productId)).map((g) => g.mediaId)).toEqual([p1])
  })

  it('adds a photo once when it is sent again, also at the same moment', async () => {
    const { ctx, storeId } = await merchant('a')
    const [p1, n1, n2] = (await seedMedia(storeId, 3)) as [string, string, string]
    const productId = await seedProduct(storeId, [p1], [p1])
    const add = (mediaIds: string[]) =>
      call(appRouter.products.addImages, { id: productId, mediaIds }, { context: ctx })

    const answers = await Promise.all(Array.from({ length: 5 }, () => add([n1, n1])))
    expect(answers.flatMap((a) => a.added)).toEqual([n1])
    const events = (await changeEvents(storeId)).length
    expect((await add([n1])).added).toEqual([])
    expect((await changeEvents(storeId)).length).toBe(events)
    // Two different photos at the same moment both get a place of their own.
    await Promise.all([add([n2]), add([n1])])
    expect(await galleryOf(productId)).toEqual(
      [p1, n1, n2].map((mediaId, position) => ({ mediaId, position })),
    )
  })

  it("does not find another store's product", async () => {
    const a = await merchant('a')
    const b = await merchant('b')
    const [p1] = (await seedMedia(a.storeId, 1)) as [string]
    const [theirs] = (await seedMedia(b.storeId, 1)) as [string]
    const productId = await seedProduct(a.storeId, [p1], [])
    await expect(
      call(appRouter.products.addImages, { id: productId, mediaIds: [theirs] }, { context: b.ctx }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect((await galleryOf(productId)).map((g) => g.mediaId)).toEqual([p1])
  })

  it('keeps to the most a product may hold, but still answers a repeat on a full one', async () => {
    const { ctx, storeId } = await merchant('a')
    const ids = await seedMedia(storeId, PRODUCT_MEDIA_MAX + 1)
    const last = ids.at(-1) as string
    const productId = await seedProduct(storeId, ids.slice(0, -1), [])
    const add = (mediaIds: string[]) =>
      call(appRouter.products.addImages, { id: productId, mediaIds }, { context: ctx })
    await expect(add([last])).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect((await add([ids[49] as string])).added).toEqual([])
    expect(await galleryOf(productId)).toHaveLength(PRODUCT_MEDIA_MAX)
    await expect(add([])).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })

  it('is refused to a role that may only read products', async () => {
    const { ctx, storeId } = await merchant('a')
    const [p1, n1] = (await seedMedia(storeId, 2)) as [string, string]
    const productId = await seedProduct(storeId, [p1], [])
    await call(appRouter.products.get, { id: productId }, { context: ctx })
    const [reader] = await owner
      .insert(role)
      .values({ storeId, name: 'Reader', slug: 'reader' })
      .returning({ id: role.id })
    const roleId = reader?.id as string
    await owner
      .insert(rolePermission)
      .values({ storeId, roleId, permission: permissions.PRODUCTS_READ })
    await owner.update(storeMember).set({ roleId }).where(eq(storeMember.storeId, storeId))
    await expect(
      call(appRouter.products.addImages, { id: productId, mediaIds: [n1] }, { context: ctx }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
