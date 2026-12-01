import { createMerchantAuth } from '@commerce/auth'
import { permissions } from '@commerce/core'
import { createDb, order, role, rolePermission, store, storeMember, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { call } from '@orpc/server'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { ApiContext } from '../src/context'
import { appRouter } from '../src/routers/_app'
import { istDayStart } from '../src/services/analytics-buckets'
import {
  createTarget,
  deleteTarget,
  listTargets,
  setTargetOnDashboard,
  suggestTargets,
  updateTarget,
} from '../src/services/analytics-targets.service'

/** Analytics → Try targets: progress from the dashboard's figures, status, suggestions, access. */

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

const NOV = { start: '2026-11-01', end: '2026-11-30' }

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

async function merchant(slug: string) {
  const headers = await signIn(`${slug}@example.com`)
  const org = await auth.api.createOrganization({ headers, body: { name: slug, slug } })
  const organizationId = org?.id as string
  await auth.api.setActiveOrganization({ headers, body: { organizationId } })
  const [s] = await owner.insert(store).values({ slug, name: slug, organizationId }).returning()
  await call(appRouter.staff.me, {}, { context: ctx(headers) })
  return { headers, organizationId, storeId: s?.id as string }
}

/** A member on a role of its own with exactly `perms`. */
async function memberWith(
  m: { organizationId: string; storeId: string },
  email: string,
  perms: string[],
) {
  const headers = await signIn(email)
  const userId = (await auth.api.getSession({ headers }))?.user.id as string
  await auth.api.addMember({ body: { userId, role: 'member', organizationId: m.organizationId } })
  await auth.api.setActiveOrganization({ headers, body: { organizationId: m.organizationId } })
  const [r] = await owner
    .insert(role)
    .values({ storeId: m.storeId, name: email, slug: email.split('@')[0] as string })
    .returning()
  if (perms.length > 0) {
    await owner
      .insert(rolePermission)
      .values(
        perms.map((permission) => ({ storeId: m.storeId, roleId: r?.id as string, permission })),
      )
  }
  await owner.insert(storeMember).values({ storeId: m.storeId, userId, roleId: r?.id as string })
  return headers
}

async function plainStore(slug: string) {
  const [s] = await owner.insert(store).values({ slug, name: slug }).returning()
  return s?.id as string
}

/** Two counted November orders (gross ₹1,500, total ₹1,500) and a cancelled one that must not count. */
async function seedNovember(storeId: string) {
  const at = (iso: string) => new Date(istDayStart(iso).getTime() + 12 * 3_600_000)
  await owner.insert(order).values([
    {
      storeId,
      number: 1,
      subtotalPaise: 100_000,
      totalPaise: 100_000,
      status: 'open',
      placedAt: at('2026-11-05'),
    },
    {
      storeId,
      number: 2,
      subtotalPaise: 50_000,
      totalPaise: 50_000,
      status: 'open',
      placedAt: at('2026-11-12'),
    },
    {
      storeId,
      number: 3,
      subtotalPaise: 70_000,
      totalPaise: 70_000,
      status: 'cancelled',
      placedAt: at('2026-11-13'),
    },
  ])
}

beforeEach(async () => {
  await resetDb(owner)
  sent.length = 0
})

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

describe('analytics targets service', () => {
  it('reads progress with the dashboard formulas: cancelled orders out, paced status, days left', async () => {
    const storeId = await plainStore('targets-a')
    const other = await plainStore('targets-b')
    await seedNovember(storeId)
    const opts = { storeId, today: '2026-11-20' }
    const base = { period: NOV, onDashboard: true }
    await withStore(app, storeId, async (tx) => {
      await createTarget(
        tx,
        { ...base, name: 'Nov target', metric: 'gross', targetValue: 300_000 },
        null,
        opts,
      )
      await createTarget(
        tx,
        { ...base, name: 'Orders', metric: 'orders', targetValue: 2 },
        null,
        opts,
      )
    })
    const list = await withStore(app, storeId, (tx) => listTargets(tx, opts))
    const gross = list.find((t) => t.metric === 'gross')
    // 20 of 30 days gone: an even pace is ₹2,000 and the store has ₹1,500.
    expect(gross).toMatchObject({
      name: 'Nov target',
      current: 150_000,
      targetValue: 300_000,
      progress: 50,
      status: 'behind',
      daysLeft: 11,
    })
    expect(list.find((t) => t.metric === 'orders')).toMatchObject({
      current: 2,
      progress: 100,
      status: 'achieved',
    })
    // After the month it is over: the gross target ended short.
    const after = await withStore(app, storeId, (tx) =>
      listTargets(tx, { storeId, today: '2026-12-02' }),
    )
    expect(after.find((t) => t.metric === 'gross')).toMatchObject({ status: 'ended', daysLeft: 0 })
    // Another store sees none of them.
    expect(await withStore(app, other, (tx) => listTargets(tx, { storeId: other }))).toEqual([])
  })

  it('edits, hides from the dashboard and deletes a target', async () => {
    const storeId = await plainStore('targets-c')
    const opts = { storeId, today: '2026-11-20' }
    const made = await withStore(app, storeId, (tx) =>
      createTarget(
        tx,
        { name: 'Nov', metric: 'sessions', targetValue: 500, period: NOV, onDashboard: true },
        null,
        opts,
      ),
    )
    const edited = await withStore(app, storeId, (tx) =>
      updateTarget(
        tx,
        made.id,
        { name: 'Sessions', metric: 'sessions', targetValue: 800, period: NOV, onDashboard: true },
        opts,
      ),
    )
    expect(edited).toMatchObject({ name: 'Sessions', targetValue: 800, current: 0 })
    await withStore(app, storeId, (tx) => setTargetOnDashboard(tx, made.id, false))
    const [hidden] = await withStore(app, storeId, (tx) => listTargets(tx, opts))
    expect(hidden?.onDashboard).toBe(false)
    await withStore(app, storeId, (tx) => deleteTarget(tx, made.id))
    expect(await withStore(app, storeId, (tx) => listTargets(tx, opts))).toEqual([])
    await expect(withStore(app, storeId, (tx) => deleteTarget(tx, made.id))).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
  })

  it('refuses a period that ends before it starts', async () => {
    const storeId = await plainStore('targets-d')
    await expect(
      withStore(app, storeId, (tx) =>
        createTarget(
          tx,
          {
            name: 'x',
            metric: 'orders',
            targetValue: 1,
            period: { start: '2026-11-30', end: '2026-11-01' },
            onDashboard: true,
          },
          null,
          { storeId },
        ),
      ),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })

  it('suggests this month from last month (+10%) and the three-month AOV, skipping empty metrics', async () => {
    const storeId = await plainStore('targets-e')
    await seedNovember(storeId)
    const list = await withStore(app, storeId, (tx) =>
      suggestTargets(tx, { storeId, today: '2026-12-10' }),
    )
    const period = { start: '2026-12-01', end: '2026-12-31' }
    expect(list).toEqual([
      // ₹1,500 + 10% = ₹1,650, rounded up to the next ₹100.
      { metric: 'gross', base: 150_000, targetValue: 170_000, basis: 'lastMonthPlus10', period },
      { metric: 'orders', base: 2, targetValue: 3, basis: 'lastMonthPlus10', period },
      { metric: 'aov', base: 75_000, targetValue: 80_000, basis: 'threeMonthAverage', period },
    ])
  })
})

describe('analytics.targets router', () => {
  it('needs the analytics permission to read or save targets', async () => {
    const m = await merchant('targets-router')
    const input = {
      name: 'Dec target',
      metric: 'orders' as const,
      targetValue: 10,
      period: { start: '2026-12-01', end: '2026-12-31' },
      onDashboard: true,
    }
    const made = await call(appRouter.analytics.targets.create, input, {
      context: ctx(m.headers),
    })
    expect(made).toMatchObject({ name: 'Dec target', targetValue: 10, onDashboard: true })

    const reader = await memberWith(m, 'analyst@example.com', [permissions.ANALYTICS_READ])
    const list = await call(appRouter.analytics.targets.list, undefined, {
      context: ctx(reader),
    })
    expect(list.map((t) => t.id)).toEqual([made.id])

    const outsider = await memberWith(m, 'packer@example.com', [permissions.ORDERS_READ])
    const c = { context: ctx(outsider) }
    await expect(call(appRouter.analytics.targets.list, undefined, c)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    await expect(call(appRouter.analytics.targets.create, input, c)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
    await expect(
      call(appRouter.analytics.targets.delete, { id: made.id }, c),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
