/** SOURCE OF TRUTH: theme file API tests — WHAT: Download theme file and Upload theme through the router: the round trip between two shops, who may do it, a refused zip and another shop's theme staying out of reach / WHY: these are the doors an uploaded zip comes in by */
import { createMerchantAuth } from '@commerce/auth'
import { createDb, role, store, storeMember, theme } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { call } from '@orpc/server'
import { and, eq } from 'drizzle-orm'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { ApiContext } from '../src/context'
import { appRouter } from '../src/routers/_app'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

const sent: { email: string; otp: string }[] = []
const auth = createMerchantAuth({
  db: app,
  baseURL: 'http://localhost:3200',
  secret: 'test-secret-test-secret-test-secret-1234',
  sendOtp: async (m) => {
    sent.push(m)
  },
})

async function signIn(email: string) {
  await auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } })
  const res = await auth.api.signInEmailOTP({
    body: { email, otp: sent.at(-1)?.otp as string },
    asResponse: true,
  })
  return new Headers({ cookie: res.headers.get('set-cookie') ?? '' })
}

const ctx = (headers: Headers): ApiContext => ({
  db: app,
  auth,
  headers,
  notifications: { add: async () => undefined },
})

async function merchantWithStore(email: string, slug: string) {
  const headers = await signIn(email)
  const org = await auth.api.createOrganization({ headers, body: { name: slug, slug } })
  const organizationId = org?.id as string
  await auth.api.setActiveOrganization({ headers, body: { organizationId } })
  const [s] = await owner.insert(store).values({ slug, name: slug, organizationId }).returning()
  if (!s) throw new Error('seed')
  return { context: ctx(headers), organizationId, storeId: s.id }
}

/** A member of the store with one of its built-in roles. */
async function helperOf(shop: { organizationId: string; storeId: string }, slug: string) {
  const headers = await signIn(`${slug}-helper@example.com`)
  const userId = (await auth.api.getSession({ headers }))?.user.id as string
  const { organizationId, storeId } = shop
  await auth.api.addMember({ body: { userId, role: 'member', organizationId } })
  await auth.api.setActiveOrganization({ headers, body: { organizationId } })
  const [found] = await owner
    .select()
    .from(role)
    .where(and(eq(role.storeId, storeId), eq(role.slug, slug)))
  if (!found) throw new Error(`no ${slug} role`)
  await owner.insert(storeMember).values({ storeId, userId, roleId: found.id })
  return ctx(headers)
}

const themesOf = (storeId: string) => owner.select().from(theme).where(eq(theme.storeId, storeId))

beforeEach(async () => {
  await resetDb(owner)
  sent.length = 0
})

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

describe('download and upload a theme', () => {
  it('brings a theme into another shop as a draft, and lists what it needs', async () => {
    const a = await merchantWithStore('a@example.com', 'shop-a')
    const b = await merchantWithStore('b@example.com', 'shop-b')
    const made = await call(
      appRouter.themes.createBlocks,
      { name: 'Summer look' },
      { context: a.context },
    )
    const [live] = await call(appRouter.themes.list, undefined, { context: b.context })

    const file = await call(appRouter.themes.download, { id: made.id }, { context: a.context })
    expect(file.name).toBe('summer-look-theme.zip')
    expect(file.type).toBe('application/zip')
    expect(Object.keys(unzipSync(new Uint8Array(await file.arrayBuffer())))[0]).toBe(
      'koomerce-theme.json',
    )

    const up = await call(appRouter.themes.import.shopify, { file }, { context: b.context })
    expect(up.report).toBeNull()
    expect(up.theme).toMatchObject({
      name: 'Summer look',
      role: 'unpublished',
      imported: false,
      settings: made.settings,
      packs: ['blocks'],
    })
    expect(up.theme.updatedBy).toBe('b@example.com')
    const rows = await themesOf(b.storeId)
    expect(rows).toHaveLength(2)
    expect(rows.find((t) => t.role === 'main')?.id).toBe(live?.id)

    const needs = await call(
      appRouter.themes.checkNeeds,
      { id: up.theme.id },
      { context: b.context },
    )
    expect(needs).toMatchObject({ brokenMedia: [], sources: [], apps: [] })
  })

  it('keeps another shop’s theme out of reach', async () => {
    const a = await merchantWithStore('a@example.com', 'shop-a')
    const b = await merchantWithStore('b@example.com', 'shop-b')
    const [theirs] = await call(appRouter.themes.list, undefined, { context: a.context })
    const id = theirs?.id as string
    await expect(
      call(appRouter.themes.download, { id }, { context: b.context }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(
      call(appRouter.themes.checkNeeds, { id }, { context: b.context }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('refuses a bad theme file in plain words and adds nothing', async () => {
    const a = await merchantWithStore('a@example.com', 'shop-a')
    await call(appRouter.themes.list, undefined, { context: a.context })
    const zip = zipSync({ 'koomerce-theme.json': strToU8('{"format":"koomerce-theme"}') })
    const file = new File([zip as Uint8Array<ArrayBuffer>], 'bad.zip')
    await expect(
      call(appRouter.themes.import.shopify, { file }, { context: a.context }),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: expect.stringContaining('This theme file is not valid'),
    })
    expect(await themesOf(a.storeId)).toHaveLength(1)
  })

  it('needs the online store: the staff role can neither download nor upload', async () => {
    const a = await merchantWithStore('a@example.com', 'shop-a')
    await call(appRouter.staff.me, {}, { context: a.context })
    const [live] = await call(appRouter.themes.list, undefined, { context: a.context })
    const file = await call(
      appRouter.themes.download,
      { id: live?.id as string },
      { context: a.context },
    )
    const staff = await helperOf(a, 'staff')
    await expect(
      call(appRouter.themes.import.shopify, { file }, { context: staff }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(
      call(appRouter.themes.download, { id: live?.id as string }, { context: staff }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await themesOf(a.storeId)).toHaveLength(1)
  })
})
