/** Our own serial numbers over the API: who may make them, the PDF, and the limits. */
import { createMerchantAuth } from '@commerce/auth'
import { createMemoryRateLimitStore, type Permission, permissions } from '@commerce/core'
import { createDb, role, rolePermission, store, storeMember } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { call } from '@orpc/server'
import { eq } from 'drizzle-orm'
import { PDFDocument } from 'pdf-lib'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { must, type SerialShop, seedSerialShop } from '../../core/src/serials/serials.fixture'
import type { ApiContext } from '../src/context'
import { appRouter } from '../src/routers/_app'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const sent: string[] = []
const auth = createMerchantAuth({
  db: app,
  baseURL: 'http://localhost:3200',
  secret: 'test-secret-test-secret-test-secret-1234',
  sendOtp: async (m) => {
    sent.push(m.otp)
  },
  sendInvite: async () => undefined,
})

let shop: SerialShop
let organizationId: string

async function signIn(email: string) {
  await auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } })
  const res = await auth.api.signInEmailOTP({
    body: { email, otp: must(sent.at(-1)) },
    asResponse: true,
  })
  return new Headers({ cookie: res.headers.get('set-cookie') ?? '' })
}

const contextOf = (headers: Headers): { context: ApiContext } => ({
  context: {
    db: app,
    auth,
    headers,
    rateLimit: createMemoryRateLimitStore(),
    notifications: { add: async () => undefined },
  },
})

/** A member of the shop who holds only these permissions. */
async function member(email: string, held: Permission[]) {
  const headers = await signIn(email)
  const userId = must(await auth.api.getSession({ headers })).user.id
  await auth.api.addMember({ body: { userId, role: 'member', organizationId } })
  await auth.api.setActiveOrganization({ headers, body: { organizationId } })
  const [r] = await owner
    .insert(role)
    .values({ storeId: shop.storeId, slug: 'limited', name: 'Limited' })
    .returning()
  const roleId = must(r).id
  await owner
    .insert(rolePermission)
    .values(held.map((permission) => ({ storeId: shop.storeId, roleId, permission })))
  await owner
    .insert(storeMember)
    .values({ storeId: shop.storeId, userId, roleId })
    .onConflictDoUpdate({ target: [storeMember.storeId, storeMember.userId], set: { roleId } })
  return contextOf(headers)
}

let boss: { context: ApiContext }
beforeEach(async () => {
  await resetDb(owner)
  sent.length = 0
  shop = await seedSerialShop(owner, app)
  const headers = await signIn('boss@example.com')
  const org = await auth.api.createOrganization({
    headers,
    body: { name: 'Waimers', slug: 'waimers' },
  })
  organizationId = must(org).id
  await auth.api.setActiveOrganization({ headers, body: { organizationId } })
  await owner.update(store).set({ organizationId }).where(eq(store.id, shop.storeId))
  boss = contextOf(headers)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const { serials } = appRouter
const how = { size: '50x25', paper: 'label' } as const
const request = (over: object = {}) => ({
  requestId: crypto.randomUUID(),
  variantId: shop.black,
  prefix: 'veil-',
  count: 10,
  ...how,
  ...over,
})

describe('our own serial numbers', () => {
  it('makes them, prints them, and prints the same ones again', async () => {
    const made = await call(serials.makeNumbers, request(), boss)
    expect(made.serials).toHaveLength(10)
    const sheet = { variantId: shop.black, serials: made.serials }
    for (const [paper, pages] of [
      ['label', 1],
      ['roll', 10],
    ] as const) {
      const { file } = await call(serials.printStickers, { ...sheet, ...how, paper }, boss)
      expect(file.type).toBe('application/pdf')
      expect(file.name).toMatch(/^stickers-VEIL-00001-.*\.pdf$/)
      expect((await PDFDocument.load(await file.arrayBuffer())).getPageCount()).toBe(pages)
    }
    const plan = await call(serials.getNumberPlan, { variantId: shop.white, count: 5 }, boss)
    expect(plan).toEqual({
      prefix: 'VEIL-',
      first: 'VEIL-00011',
      last: 'VEIL-00015',
      lastPrint: { size: '50x25', paper: 'roll' },
    })
  })

  it('refuses in plain words', async () => {
    await expect(call(serials.makeNumbers, request({ count: 11 }), boss)).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'Only 10 units in stock have no number.',
    })
    await expect(call(serials.makeNumbers, request({ count: 1001 }), boss)).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    })
    // Refused before anything is made.
    await expect(
      call(serials.makeNumbers, request({ prefix: 'LONGPREFIX-' }), boss),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    const made = await call(
      serials.makeNumbers,
      request({ prefix: 'LONGPREFIX-', size: '75x50' }),
      boss,
    )
    expect(made.serials[0]).toBe('LONGPREFIX-00001')
    await expect(
      call(
        serials.printStickers,
        { variantId: shop.black, serials: made.serials, size: '40x20', paper: 'a4' },
        boss,
      ),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'LONGPREFIX-00001 is too long for this sticker. Choose a larger sticker.',
    })
  })

  it('needs the permission that adding serials needs', async () => {
    const reader = await member('reader@example.com', [permissions.INVENTORY_READ])
    await expect(call(serials.makeNumbers, request(), reader)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    await expect(
      call(serials.printStickers, { variantId: shop.black, serials: ['A'], ...how }, reader),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await call(serials.getNumberPlan, { variantId: shop.black }, reader)).prefix).toBe(
      'HYPERLIG-',
    )
  })
})
