import { createMerchantAuth } from '@commerce/auth'
import { createMemoryRateLimitStore } from '@commerce/core'
import {
  aiJob,
  aiUsage,
  cartSuggestion,
  createDb,
  product,
  role,
  store,
  storeMember,
  variant,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { call } from '@orpc/server'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { ApiContext } from '../src/context'
import { appRouter } from '../src/routers/_app'

/*
 * "Suggestions picked by AI" over the API: the app and permission guards, the refusals before a
 * run starts (no AI, feature off, not enough credits), the queue, and one store's ids sent by
 * another. AI_PROVIDER=mock answers; a real provider is never called.
 */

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

const AI_KEYS = ['AI_PROVIDER', 'AI_GATEWAY_API_KEY', 'OPENROUTER_API_KEY', 'AI_MODEL'] as const
const savedEnv = Object.fromEntries(AI_KEYS.map((k) => [k, process.env[k]]))

beforeEach(async () => {
  for (const k of AI_KEYS) delete process.env[k]
  process.env.AI_PROVIDER = 'mock'
  await resetDb(owner)
})

afterAll(async () => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  await owner.$client.end()
  await app.$client.end()
})

async function signIn(email: string) {
  await auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } })
  const res = await auth.api.signInEmailOTP({
    body: { email, otp: sent.at(-1)?.otp as string },
    asResponse: true,
  })
  return new Headers({ cookie: res.headers.get('set-cookie') ?? '' })
}

const contextOf = (headers: Headers): ApiContext => ({
  db: app,
  auth,
  headers,
  notifications: { add: async () => undefined },
  rateLimit: createMemoryRateLimitStore(),
})

/** A signed-in owner whose store has the app, with one product per title. */
async function merchant(slug: string, titles: string[], installed = ['cart-upsell']) {
  const headers = await signIn(`${slug}@example.com`)
  const org = await auth.api.createOrganization({ headers, body: { name: slug, slug } })
  const organizationId = org?.id as string
  await auth.api.setActiveOrganization({ headers, body: { organizationId } })
  const [s] = await owner
    .insert(store)
    .values({ slug, name: slug, organizationId, apps: { installed } })
    .returning()
  const storeId = s?.id as string
  const ids: string[] = []
  for (const title of titles) {
    const [p] = await owner
      .insert(product)
      .values({ storeId, handle: title, title, status: 'active' })
      .returning()
    await owner
      .insert(variant)
      .values({ storeId, productId: p?.id as string, title: 'Default', pricePaise: 10_000 })
    ids.push(p?.id as string)
  }
  return { context: contextOf(headers), storeId, organizationId, ids }
}

const router = appRouter.cartUpsell

describe('starting a run', () => {
  it('picks, then approves what was on screen, and tells what the cart does with it', async () => {
    const a = await merchant('a', ['mouse', 'pad', '8k dongle'])
    const before = await call(router.getSuggestions, undefined, { context: a.context })
    expect(before).toMatchObject({ ai: 'ready', run: null, cart: 'not_live', never: [] })
    const estimate = await call(router.estimateSuggestions, undefined, { context: a.context })
    expect(estimate).toMatchObject({ creditsLeft: 500, all: { products: 3, fits: true } })

    await call(router.pickSuggestions, { scope: 'all' }, { context: a.context })
    const state = await call(router.getSuggestions, undefined, { context: a.context })
    expect(state.run).toMatchObject({ status: 'done', done: 3 })
    // The mock flags a dongle whose fit the page does not state.
    expect(state.counts).toEqual({ to_check: 1, needs_look: 2, nothing_fits: 0, live: 0 })
    const look = await call(router.listSuggestions, { tab: 'needs_look' }, { context: a.context })
    expect(look.items[0]?.check).toContain('does not say')

    expect(
      await call(router.approveAllSuggestions, { asOf: state.asOf }, { context: a.context }),
    ).toEqual({ approved: 1 })
    const after = await call(router.getSuggestions, undefined, { context: a.context })
    expect(after.counts).toMatchObject({ to_check: 0, needs_look: 2, live: 1 })
  })

  it('is queued for the worker, and refuses a second run meanwhile', async () => {
    const a = await merchant('a', ['mouse', 'pad'])
    const added: unknown[] = []
    const context = {
      ...a.context,
      aiBulk: {
        add: async (_: string, data: unknown, opts?: { jobId?: string }) => {
          added.push(data)
          expect(opts?.jobId).not.toContain(':')
        },
      },
    }
    const job = await call(router.pickSuggestions, { scope: 'try' }, { context })
    expect(added).toEqual([{ storeId: a.storeId, jobId: job.id }])
    await expect(call(router.pickSuggestions, { scope: 'all' }, { context })).rejects.toMatchObject(
      { code: 'PRECONDITION_FAILED', data: { reason: 'CART_SUGGESTIONS_RUNNING' } },
    )
    expect(await call(router.stopSuggestions, undefined, { context })).toEqual({ stopped: true })
    const state = await call(router.getSuggestions, undefined, { context })
    expect(state.run).toMatchObject({ status: 'cancelled', left: 2 })
  })

  it('refuses when the credits left would not cover it, and writes nothing', async () => {
    const a = await merchant('a', ['mouse', 'pad'])
    const month = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 7)
    await owner
      .insert(aiUsage)
      .values({ storeId: a.storeId, month, feature: 'assistant', creditMillis: 499_950 })
    await expect(
      call(router.pickSuggestions, { scope: 'all' }, { context: a.context }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', data: { reason: 'quota' } })
    expect(await owner.select().from(aiJob)).toEqual([])
  })

  it('refuses with AI off, the feature off, or the app not installed', async () => {
    const a = await merchant('a', ['mouse', 'pad'])
    const start = () => call(router.pickSuggestions, { scope: 'all' }, { context: a.context })
    await call(
      appRouter.ai.saveSettings,
      { features: { bulkWriter: false } },
      { context: a.context },
    )
    expect((await call(router.getSuggestions, undefined, { context: a.context })).ai).toBe(
      'feature_off',
    )
    await expect(start()).rejects.toMatchObject({ data: { reason: 'feature_off' } })
    delete process.env.AI_PROVIDER
    expect((await call(router.getSuggestions, undefined, { context: a.context })).ai).toBe('ai_off')
    await expect(start()).rejects.toMatchObject({ data: { reason: 'ai_off' } })
    process.env.AI_PROVIDER = 'mock'
    const none = await merchant('none', ['mouse', 'pad'], [])
    await expect(
      call(router.pickSuggestions, { scope: 'all' }, { context: none.context }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
    await expect(
      call(router.getSuggestions, undefined, { context: none.context }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
  })
})

describe('who may change it', () => {
  it('another store’s products cannot be read, approved, offered or listed', async () => {
    const a = await merchant('a', ['a-mouse', 'a-pad'])
    const b = await merchant('b', ['b-mouse', 'b-pad'])
    await call(router.pickSuggestions, { scope: 'all' }, { context: b.context })
    const theirs = b.ids[0] as string
    const context = a.context
    await expect(
      call(router.getSuggestion, { productId: theirs }, { context }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(
      call(router.approveSuggestion, { productId: theirs }, { context }),
    ).rejects.toThrow()
    await expect(
      call(
        router.saveSuggestion,
        { productId: a.ids[0] as string, productIds: [theirs] },
        { context },
      ),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' })
    expect(await call(router.saveNeverSuggest, { productIds: [theirs] }, { context })).toEqual([])
    await call(router.keepApprovedSuggestion, { productId: theirs }, { context })
    const rows = await owner.select().from(cartSuggestion)
    expect(rows.every((r) => r.storeId === b.storeId && r.live === null)).toBe(true)
  })

  it('a member without discounts access can neither read nor start one', async () => {
    const a = await merchant('a', ['mouse', 'pad'])
    await call(appRouter.staff.me, {}, { context: a.context })
    const headers = await signIn('helper@example.com')
    const userId = (await auth.api.getSession({ headers }))?.user.id as string
    await auth.api.addMember({ body: { userId, role: 'member', organizationId: a.organizationId } })
    await auth.api.setActiveOrganization({ headers, body: { organizationId: a.organizationId } })
    const [r] = await owner
      .select()
      .from(role)
      .where(and(eq(role.storeId, a.storeId), eq(role.slug, 'staff')))
    await owner.insert(storeMember).values({ storeId: a.storeId, userId, roleId: r?.id as string })
    const context = contextOf(headers)
    await expect(call(router.pickSuggestions, { scope: 'all' }, { context })).rejects.toMatchObject(
      { code: 'FORBIDDEN' },
    )
    await expect(call(router.getSuggestions, undefined, { context })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    })
  })
})
