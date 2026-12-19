/** SOURCE OF TRUTH: merchant app push tests — WHAT: who gets the app's new-order push (role may see orders, phone signed in, Order alerts on, at or above "Only orders above"), its words and sound, batches of 100, and that a DeviceNotRegistered token is dropped / WHY: a push lands on someone's phone, so a wrong filter shows orders to staff who may not see them or wakes someone who switched alerts off */
import { address, authSchema, createDb, order, outboxEvent, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { listRoles, saveRole, seedSystemRoles, upsertMember } from '../permissions/service'
import { deliverMobilePushJob, EXPO_PUSH_URL, type ExpoMessage } from './mobile-deliver'
import { registerMobilePushToken, saveMobilePushSettings } from './mobile-devices'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const token = (id: string) => `ExponentPushToken[${id}]`

/** A fake Expo: records every batch; tokens in `gone` answer DeviceNotRegistered. */
function fakeExpo(opts: { gone?: string[]; status?: number } = {}) {
  const batches: ExpoMessage[][] = []
  const urls: string[] = []
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    urls.push(String(url))
    const batch = JSON.parse(String(init?.body)) as ExpoMessage[]
    batches.push(batch)
    if (opts.status && opts.status !== 200) {
      return new Response(JSON.stringify({ errors: [{ message: 'busy' }] }), {
        status: opts.status,
      })
    }
    const data = batch.map((m) =>
      opts.gone?.includes(m.to)
        ? {
            status: 'error',
            message: `"${m.to}" is not a registered push notification recipient`,
            details: { error: 'DeviceNotRegistered' },
          }
        : { status: 'ok', id: `t-${m.to}` },
    )
    return new Response(JSON.stringify({ data }), { status: 200 })
  }) as typeof fetch
  return { fetch: fetchFn, batches, urls, sent: () => batches.flat() }
}

/** A signed-in phone for a user; `revoked` makes it a signed-out one. */
async function phone(userId: string, id: string, opts: { revoked?: boolean } = {}) {
  const now = new Date()
  await owner.insert(authSchema.mobileSession).values({
    id,
    userId,
    expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
    revokedAt: opts.revoked ? now : null,
  })
  await registerMobilePushToken(app, { sessionId: id, token: token(id), platform: 'android' })
}

/** Owner, staff, and a member whose role cannot see orders; each with a phone. */
async function seed() {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'Waimers' }).returning()
  if (!s) throw new Error('seed')
  const storeId = s.id
  const users = ['u-owner', 'u-staff', 'u-packer', 'u-gone']
  await owner
    .insert(authSchema.user)
    .values(users.map((id) => ({ id, name: id, email: `${id}@example.com` })))
  await withStore(owner, storeId, async (tx) => {
    await seedSystemRoles(tx, storeId)
    const roles = await listRoles(tx, storeId)
    const roleOf = (slug: string) => roles.find((r) => r.slug === slug)?.id as string
    const noOrders = await saveRole(tx, { storeId, name: 'Content only', permissions: [] })
    await upsertMember(tx, { storeId, userId: 'u-owner', roleId: roleOf('owner') })
    await upsertMember(tx, { storeId, userId: 'u-staff', roleId: roleOf('staff') })
    await upsertMember(tx, { storeId, userId: 'u-packer', roleId: noOrders })
    await upsertMember(tx, { storeId, userId: 'u-gone', roleId: roleOf('staff') })
  })
  await phone('u-owner', 'owner1')
  await phone('u-staff', 'staff1')
  await phone('u-packer', 'packer1')
  await phone('u-gone', 'gone1', { revoked: true })
  return { storeId }
}

async function newOrder(
  storeId: string,
  totalPaise: number,
  opts: { isTest?: boolean; number?: number } = {},
) {
  const [a] = await owner
    .insert(address)
    .values({
      storeId,
      name: 'Asha Rao',
      line1: '1 MG Road',
      city: 'Delhi',
      stateCode: 'DL',
      pincode: '110001',
      phone: '+919800000000',
    })
    .returning()
  const [o] = await owner
    .insert(order)
    .values({
      storeId,
      number: opts.number ?? 2481,
      status: 'open',
      subtotalPaise: totalPaise,
      totalPaise,
      paymentMethod: 'cod',
      shippingAddressId: a?.id,
      isTest: opts.isTest ?? false,
    })
    .returning()
  const [row] = await owner
    .insert(outboxEvent)
    .values({ storeId, type: 'order.placed', payload: { orderId: o?.id } })
    .returning({ id: outboxEvent.id })
  return { orderId: o?.id as string, outboxId: row?.id as string }
}

describe('deliverMobilePushJob', () => {
  it('pushes a new order to signed-in phones of members who may see orders', async () => {
    const { storeId } = await seed()
    const { orderId, outboxId } = await newOrder(storeId, 249900)
    const expo = fakeExpo()
    const r = await deliverMobilePushJob(app, { storeId, outboxId }, { fetch: expo.fetch })
    expect(expo.urls).toEqual([EXPO_PUSH_URL])
    expect(
      expo
        .sent()
        .map((m) => m.to)
        .sort(),
    ).toEqual([token('owner1'), token('staff1')])
    expect(r).toMatchObject({ members: 3, sent: 2, failed: 0, gone: 0 })
    const m = expo.sent()[0]
    expect(m).toMatchObject({
      title: 'New order #2481',
      body: '₹2,499 · Asha',
      sound: 'order_coin.wav',
      channelId: 'orders',
      priority: 'high',
      data: { type: 'new_order', orderId, storeId },
    })
  })

  it('respects Order alerts off, Sound off and Only orders above', async () => {
    const { storeId } = await seed()
    await saveMobilePushSettings(app, 'owner1', {
      alertsOn: true,
      soundOn: false,
      minTotalPaise: 100_000,
    })
    await saveMobilePushSettings(app, 'staff1', {
      alertsOn: false,
      soundOn: true,
      minTotalPaise: null,
    })
    const small = await newOrder(storeId, 50_000)
    const quiet = fakeExpo()
    await deliverMobilePushJob(app, { storeId, outboxId: small.outboxId }, { fetch: quiet.fetch })
    // Under the owner's ₹1,000 and staff turned alerts off: nobody, and Expo is not called.
    expect(quiet.batches).toEqual([])

    const big = await newOrder(storeId, 150_000, { number: 2482 })
    const expo = fakeExpo()
    await deliverMobilePushJob(app, { storeId, outboxId: big.outboxId }, { fetch: expo.fetch })
    expect(expo.sent()).toHaveLength(1)
    expect(expo.sent()[0]).toMatchObject({ to: token('owner1'), channelId: 'orders-silent' })
    expect(expo.sent()[0]?.sound).toBeUndefined()
  })

  it('drops a token Expo says is DeviceNotRegistered', async () => {
    const { storeId } = await seed()
    const { outboxId } = await newOrder(storeId, 1000)
    const expo = fakeExpo({ gone: [token('staff1')] })
    const r = await deliverMobilePushJob(app, { storeId, outboxId }, { fetch: expo.fetch })
    expect(r).toMatchObject({ sent: 1, gone: 1 })
    const [row] = await app
      .select()
      .from(authSchema.mobilePush)
      .where(eq(authSchema.mobilePush.sessionId, 'staff1'))
    expect(row?.expoPushToken).toBeNull()
  })

  it('sends nothing for a test order', async () => {
    const { storeId } = await seed()
    const { outboxId } = await newOrder(storeId, 1000, { isTest: true })
    const expo = fakeExpo()
    const r = await deliverMobilePushJob(app, { storeId, outboxId }, { fetch: expo.fetch })
    expect(expo.batches).toEqual([])
    expect(r.sent).toBe(0)
  })

  it('splits more than 100 phones into batches of 100', async () => {
    const { storeId } = await seed()
    for (let i = 0; i < 150; i++) await phone('u-owner', `extra${i}`)
    const { outboxId } = await newOrder(storeId, 1000)
    const expo = fakeExpo()
    const r = await deliverMobilePushJob(app, { storeId, outboxId }, { fetch: expo.fetch })
    expect(expo.batches.map((b) => b.length)).toEqual([100, 52])
    expect(r.sent).toBe(152)
  })

  it('throws (so the job retries) when Expo is down and nothing went out', async () => {
    const { storeId } = await seed()
    const { outboxId } = await newOrder(storeId, 1000)
    const expo = fakeExpo({ status: 503 })
    await expect(
      deliverMobilePushJob(app, { storeId, outboxId }, { fetch: expo.fetch }),
    ).rejects.toThrow('expo 503')
  })
})
