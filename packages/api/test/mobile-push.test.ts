import { createMerchantAuth } from '@commerce/auth'
import { createMemoryRateLimitStore, type RateLimitStore } from '@commerce/core'
import { authSchema, createDb, store } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { call, ORPCError } from '@orpc/server'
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
const TOKEN_A = 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]'

async function storeWithOwner(email: string, slug: string) {
  await auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } })
  const res = await auth.api.signInEmailOTP({
    body: { email, otp: sent.at(-1)?.otp as string },
    asResponse: true,
  })
  const headers = new Headers({ cookie: res.headers.get('set-cookie') ?? '' })
  const org = await auth.api.createOrganization({ headers, body: { name: slug, slug } })
  await owner.insert(store).values({ slug, name: slug, organizationId: org?.id as string })
  return headers
}

async function appSignIn(email: string) {
  await call(appRouter.mobileAuth.requestCode, { email }, { context: ctx() })
  const otp = sent.at(-1)?.otp as string
  const t = await call(appRouter.mobileAuth.verifyCode, { email, otp }, { context: ctx() })
  return ctx(bearer(t.accessToken))
}

const pushRows = () => app.select().from(authSchema.mobilePush)

beforeEach(async () => {
  await resetDb(owner)
  sent.length = 0
  rateLimit = createMemoryRateLimitStore()
})

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

describe('mobile push token and settings', () => {
  it('starts with every switch on, saves them, and keeps them per phone', async () => {
    await storeWithOwner('asha@example.com', 'asha')
    const phone = await appSignIn('asha@example.com')
    const other = await appSignIn('asha@example.com')

    expect(await call(appRouter.mobileAuth.pushSettings, undefined, { context: phone })).toEqual({
      alertsOn: true,
      soundOn: true,
      minTotalPaise: null,
      registered: false,
    })
    const saved = await call(
      appRouter.mobileAuth.savePushSettings,
      { alertsOn: true, soundOn: false, minTotalPaise: 100_000 },
      { context: phone },
    )
    expect(saved).toMatchObject({ soundOn: false, minTotalPaise: 100_000, registered: false })
    // The other phone of the same person is untouched.
    expect(
      await call(appRouter.mobileAuth.pushSettings, undefined, { context: other }),
    ).toMatchObject({ soundOn: true, minTotalPaise: null })
  })

  it('registers a token, moves it off an older session, and sign out removes it', async () => {
    await storeWithOwner('asha@example.com', 'asha')
    const first = await appSignIn('asha@example.com')
    await call(
      appRouter.mobileAuth.registerPushToken,
      { token: TOKEN_A, platform: 'android' },
      { context: first },
    )
    // Same phone signs in again without signing out: the token follows the new session.
    const second = await appSignIn('asha@example.com')
    await call(
      appRouter.mobileAuth.registerPushToken,
      { token: TOKEN_A, platform: 'android' },
      { context: second },
    )
    const rows = await pushRows()
    expect(rows.filter((r) => r.expoPushToken === TOKEN_A)).toHaveLength(1)
    expect(
      (await call(appRouter.mobileAuth.pushSettings, undefined, { context: second })).registered,
    ).toBe(true)
    expect(
      (await call(appRouter.mobileAuth.pushSettings, undefined, { context: first })).registered,
    ).toBe(false)

    await call(appRouter.mobileAuth.removePushToken, undefined, { context: second })
    expect((await pushRows()).every((r) => r.expoPushToken === null)).toBe(true)

    await call(
      appRouter.mobileAuth.registerPushToken,
      { token: TOKEN_A, platform: 'ios' },
      { context: second },
    )
    await call(appRouter.mobileAuth.signOut, undefined, { context: second })
    expect((await pushRows()).some((r) => r.expoPushToken === TOKEN_A)).toBe(false)
  })

  it('refuses something that is not an Expo token, and a browser session', async () => {
    const cookie = await storeWithOwner('asha@example.com', 'asha')
    const phone = await appSignIn('asha@example.com')
    await expect(
      call(
        appRouter.mobileAuth.registerPushToken,
        { token: 'https://evil.example.com/hook', platform: 'ios' },
        { context: phone },
      ),
    ).rejects.toBeInstanceOf(ORPCError)
    const err = await call(appRouter.mobileAuth.pushSettings, undefined, {
      context: ctx(cookie),
    }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ORPCError)
    expect((err as ORPCError<string, unknown>).code).toBe('FORBIDDEN')
  })
})
