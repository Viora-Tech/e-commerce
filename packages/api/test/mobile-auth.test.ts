import { createMerchantAuth, stepUpAgeMs } from '@commerce/auth'
import { createMemoryRateLimitStore, type RateLimitStore } from '@commerce/core'
import { authSchema, createDb, store } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { call, ORPCError } from '@orpc/server'
import { sql } from 'drizzle-orm'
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
  sendInvite: async () => undefined,
})

let rateLimit: RateLimitStore

function ctx(headers: Headers = new Headers()): ApiContext {
  return { db: app, auth, headers, rateLimit, notifications: { add: async () => undefined } }
}

const bearer = (token: string) => new Headers({ authorization: `Bearer ${token}` })

async function cookieSignIn(email: string) {
  await auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } })
  const res = await auth.api.signInEmailOTP({
    body: { email, otp: sent.at(-1)?.otp as string },
    asResponse: true,
  })
  return new Headers({ cookie: res.headers.get('set-cookie') ?? '' })
}

/** A member (signed in on the web) who owns a store. */
async function storeWithOwner(email: string, slug: string) {
  const headers = await cookieSignIn(email)
  const org = await auth.api.createOrganization({ headers, body: { name: slug, slug } })
  const organizationId = org?.id as string
  await auth.api.setActiveOrganization({ headers, body: { organizationId } })
  const [s] = await owner
    .insert(store)
    .values({ slug, name: `Store ${slug}`, organizationId })
    .returning()
  if (!s) throw new Error('seed')
  return { headers, organizationId, storeId: s.id }
}

/** The app's sign-in: request a code, then trade it for tokens. */
async function appSignIn(email: string, deviceName = "Asha's iPhone") {
  await call(appRouter.mobileAuth.requestCode, { email }, { context: ctx() })
  const otp = sent.at(-1)?.otp as string
  return call(appRouter.mobileAuth.verifyCode, { email, otp, deviceName }, { context: ctx() })
}

/** The ORPCError a call is refused with. */
async function refusal(p: Promise<unknown>): Promise<ORPCError<string, { reason?: string }>> {
  try {
    await p
  } catch (error) {
    if (error instanceof ORPCError) return error
    throw error
  }
  throw new Error('expected the call to be refused')
}

beforeEach(async () => {
  await resetDb(owner)
  sent.length = 0
  rateLimit = createMemoryRateLimitStore()
})

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

describe('mobile token sign-in', () => {
  it('trades the email code for tokens that open the store like a cookie', async () => {
    const { storeId, organizationId } = await storeWithOwner('asha@example.com', 'asha')
    const browserSessions = (await app.select().from(authSchema.session)).length

    const tokens = await appSignIn('asha@example.com')
    expect(tokens.tokenType).toBe('Bearer')
    expect(tokens.accessToken).toMatch(/^kmm_at_[A-Za-z0-9_-]{43}$/)
    expect(tokens.refreshToken).toMatch(/^kmm_rt_[A-Za-z0-9_-]{43}$/)
    expect(tokens.accessTokenExpiresAt.getTime()).toBeLessThan(
      tokens.refreshTokenExpiresAt.getTime(),
    )
    // One store: the app starts in it.
    expect(tokens.activeOrganizationId).toBe(organizationId)
    // Better Auth's browser session from the code check is closed again.
    expect((await app.select().from(authSchema.session)).length).toBe(browserSessions)

    const me = await call(appRouter.me, undefined, { context: ctx(bearer(tokens.accessToken)) })
    expect(me.user.email).toBe('asha@example.com')
    expect(me.sessionId).toMatch(/^mobile:/)
    const current = await call(appRouter.store.current, undefined, {
      context: ctx(bearer(tokens.accessToken)),
    })
    expect(current?.id).toBe(storeId)

    // Only hashes at rest, and the device name kept.
    const [row] = await app.select().from(authSchema.mobileSession)
    expect(row?.deviceName).toBe("Asha's iPhone")
    expect(row?.accessTokenHash).toMatch(/^[0-9a-f]{64}$/)
    const dump = JSON.stringify(
      await owner.execute(
        sql`select s.*, r.* from mobile_session s join mobile_refresh_token r on r.session_id = s.id`,
      ),
    )
    expect(dump).not.toContain(tokens.accessToken.slice(7))
    expect(dump).not.toContain(tokens.refreshToken.slice(7))
  })

  it('refuses a wrong code', async () => {
    await call(appRouter.mobileAuth.requestCode, { email: 'a@example.com' }, { context: ctx() })
    const err = await refusal(
      call(
        appRouter.mobileAuth.verifyCode,
        { email: 'a@example.com', otp: '000000' },
        { context: ctx() },
      ),
    )
    expect(err.code).toBe('UNAUTHORIZED')
    expect(await app.select().from(authSchema.mobileSession)).toHaveLength(0)
  })

  it('rate limits code requests per email like the web login', async () => {
    for (let i = 0; i < 5; i++) {
      await call(appRouter.mobileAuth.requestCode, { email: 'a@example.com' }, { context: ctx() })
    }
    const err = await refusal(
      call(appRouter.mobileAuth.requestCode, { email: 'A@example.com ' }, { context: ctx() }),
    )
    expect(err.code).toBe('TOO_MANY_REQUESTS')
  })

  it("lists the member's stores, switches between them, and never into someone else's", async () => {
    const a = await storeWithOwner('asha@example.com', 'asha')
    // A second store for Asha: the app now starts with none picked.
    const org2 = await auth.api.createOrganization({
      headers: a.headers,
      body: { name: 'asha-two', slug: 'asha-two' },
    })
    const [s2] = await owner
      .insert(store)
      .values({ slug: 'asha-two', name: 'Store two', organizationId: org2?.id as string })
      .returning()
    const b = await storeWithOwner('bilal@example.com', 'bilal')

    const tokens = await appSignIn('asha@example.com')
    expect(tokens.activeOrganizationId).toBeNull()
    const phone = ctx(bearer(tokens.accessToken))

    const listed = await call(appRouter.mobileAuth.stores, undefined, { context: phone })
    expect(listed.stores.map((s) => s.organizationId).sort()).toEqual(
      [a.organizationId, org2?.id].sort(),
    )
    expect(listed.activeOrganizationId).toBeNull()
    expect((await refusal(call(appRouter.store.current, undefined, { context: phone }))).code).toBe(
      'PRECONDITION_FAILED',
    )

    await call(
      appRouter.mobileAuth.switchStore,
      { organizationId: org2?.id as string },
      { context: phone },
    )
    expect((await call(appRouter.store.current, undefined, { context: phone }))?.id).toBe(s2?.id)

    const err = await refusal(
      call(
        appRouter.mobileAuth.switchStore,
        { organizationId: b.organizationId },
        { context: phone },
      ),
    )
    expect(err.code).toBe('FORBIDDEN')
    // Still in her own store.
    expect((await call(appRouter.store.current, undefined, { context: phone }))?.id).toBe(s2?.id)
  })

  it('rotates the refresh token: the old pair stops working, the new one works', async () => {
    await storeWithOwner('asha@example.com', 'asha')
    const first = await appSignIn('asha@example.com')
    const second = await call(
      appRouter.mobileAuth.refresh,
      { refreshToken: first.refreshToken },
      { context: ctx() },
    )
    expect(second.refreshToken).not.toBe(first.refreshToken)
    expect(second.accessToken).not.toBe(first.accessToken)

    const old = await refusal(
      call(appRouter.me, undefined, { context: ctx(bearer(first.accessToken)) }),
    )
    expect(old.code).toBe('UNAUTHORIZED')
    expect(old.data?.reason).toBe('invalid_token')
    const me = await call(appRouter.me, undefined, { context: ctx(bearer(second.accessToken)) })
    expect(me.user.email).toBe('asha@example.com')

    const third = await call(
      appRouter.mobileAuth.refresh,
      { refreshToken: second.refreshToken },
      { context: ctx() },
    )
    expect(third.accessToken).toMatch(/^kmm_at_/)
  })

  it('a refresh token used twice signs the whole session out', async () => {
    await storeWithOwner('asha@example.com', 'asha')
    const first = await appSignIn('asha@example.com')
    const second = await call(
      appRouter.mobileAuth.refresh,
      { refreshToken: first.refreshToken },
      { context: ctx() },
    )

    // Someone replays the spent token.
    const reused = await refusal(
      call(appRouter.mobileAuth.refresh, { refreshToken: first.refreshToken }, { context: ctx() }),
    )
    expect(reused.code).toBe('UNAUTHORIZED')
    expect(reused.data?.reason).toBe('refresh_reused')

    // The phone's own newer tokens are dead too.
    expect(
      (await refusal(call(appRouter.me, undefined, { context: ctx(bearer(second.accessToken)) })))
        .code,
    ).toBe('UNAUTHORIZED')
    const next = await refusal(
      call(appRouter.mobileAuth.refresh, { refreshToken: second.refreshToken }, { context: ctx() }),
    )
    expect(next.data?.reason).toBe('refresh_invalid')
    const [row] = await app.select().from(authSchema.mobileSession)
    expect(row?.revokedReason).toBe('refresh_reused')
    expect(row?.accessTokenHash).toBeNull()
  })

  it('says access_expired once the access token runs out, so the app refreshes', async () => {
    await storeWithOwner('asha@example.com', 'asha')
    const tokens = await appSignIn('asha@example.com')
    await owner
      .update(authSchema.mobileSession)
      .set({ accessExpiresAt: new Date(Date.now() - 1000) })
    const err = await refusal(
      call(appRouter.me, undefined, { context: ctx(bearer(tokens.accessToken)) }),
    )
    expect(err.code).toBe('UNAUTHORIZED')
    expect(err.data?.reason).toBe('access_expired')
    const fresh = await call(
      appRouter.mobileAuth.refresh,
      { refreshToken: tokens.refreshToken },
      { context: ctx() },
    )
    const me = await call(appRouter.me, undefined, { context: ctx(bearer(fresh.accessToken)) })
    expect(me.user.email).toBe('asha@example.com')
  })

  it('sign out revokes both tokens', async () => {
    await storeWithOwner('asha@example.com', 'asha')
    const tokens = await appSignIn('asha@example.com')
    await call(appRouter.mobileAuth.signOut, undefined, {
      context: ctx(bearer(tokens.accessToken)),
    })
    expect(
      (await refusal(call(appRouter.me, undefined, { context: ctx(bearer(tokens.accessToken)) })))
        .code,
    ).toBe('UNAUTHORIZED')
    const err = await refusal(
      call(appRouter.mobileAuth.refresh, { refreshToken: tokens.refreshToken }, { context: ctx() }),
    )
    expect(err.code).toBe('UNAUTHORIZED')
  })

  it('"sign out other devices" on the web signs the phones out too', async () => {
    const { headers } = await storeWithOwner('asha@example.com', 'asha')
    const tokens = await appSignIn('asha@example.com')
    await call(appRouter.account.revokeOtherSessions, undefined, { context: ctx(headers) })
    expect(
      (await refusal(call(appRouter.me, undefined, { context: ctx(bearer(tokens.accessToken)) })))
        .code,
    ).toBe('UNAUTHORIZED')
  })

  it('a fresh app sign-in counts as a recent step-up', async () => {
    await storeWithOwner('asha@example.com', 'asha')
    const tokens = await appSignIn('asha@example.com')
    const me = await call(appRouter.me, undefined, { context: ctx(bearer(tokens.accessToken)) })
    const age = await stepUpAgeMs(app, me.sessionId)
    expect(age).not.toBeNull()
    expect(age as number).toBeLessThan(60_000)
  })
})

describe('cookie sessions are unchanged', () => {
  it('a browser still signs in by cookie, and cannot use the token-only calls', async () => {
    const { headers, storeId } = await storeWithOwner('asha@example.com', 'asha')
    const me = await call(appRouter.me, undefined, { context: ctx(headers) })
    expect(me.sessionId).not.toMatch(/^mobile:/)
    expect((await call(appRouter.store.current, undefined, { context: ctx(headers) }))?.id).toBe(
      storeId,
    )
    expect(
      (await refusal(call(appRouter.mobileAuth.signOut, undefined, { context: ctx(headers) })))
        .code,
    ).toBe('FORBIDDEN')
  })

  it('another Authorization value next to a cookie leaves the cookie in charge', async () => {
    const { headers } = await storeWithOwner('asha@example.com', 'asha')
    const withOther = new Headers(headers)
    withOther.set('authorization', 'Bearer kmc_live_something')
    const me = await call(appRouter.me, undefined, { context: ctx(withOther) })
    expect(me.user.email).toBe('asha@example.com')
  })

  it('a bad app token is refused even with a valid cookie (no fallback)', async () => {
    const { headers } = await storeWithOwner('asha@example.com', 'asha')
    const both = new Headers(headers)
    both.set('authorization', `Bearer kmm_at_${'x'.repeat(43)}`)
    const err = await refusal(call(appRouter.me, undefined, { context: ctx(both) }))
    expect(err.code).toBe('UNAUTHORIZED')
    expect(err.data?.reason).toBe('invalid_token')
  })
})
