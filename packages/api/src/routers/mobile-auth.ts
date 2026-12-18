import {
  closeBetterAuthSession,
  issueMobileSession,
  MOBILE_SESSION_PREFIX,
  mobileStoresOf,
  revokeMobileSession,
  rotateMobileRefresh,
  switchMobileStore,
} from '@commerce/auth'
import {
  checkRateLimit,
  clientIp,
  createMemoryRateLimitStore,
  deleteMobilePush,
  ExpoPushTokenSchema,
  MobilePushPlatformSchema,
  MobilePushSettingsSchema,
  mobilePushSettingsOf,
  type RateLimitRule,
  rateLimitKey,
  registerMobilePushToken,
  removeMobilePushToken,
  retryAfterSeconds,
  saveMobilePushSettings,
} from '@commerce/core'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import type { ApiContext } from '../context'
import { base, protectedProcedure } from '../procedures'

/**
 * Token sign-in for the merchant mobile app (Expo). Same email code as the web login (Better
 * Auth's email OTP: same sender, same code rules), but the answer is an access + refresh token
 * pair instead of a cookie. The app then calls every admin procedure on `/api/rpc` with
 * `Authorization: Bearer <access token>`; `procedures/base.ts` resolves it like a cookie
 * session, so permissions, store scoping and approvals are exactly the web admin's.
 * Handoff: docs/handoff/changes/2026-12-18-mobile-token-login.md.
 */

const fallbackRateLimit = createMemoryRateLimitStore()
const MIN = 60 * 1000

/** The web login's limits for sending a code (`apps/admin/src/app/api/auth`). */
const SEND_IP_RULE: RateLimitRule = { limit: 10, windowMs: 10 * MIN }
const SEND_EMAIL_RULE: RateLimitRule = { limit: 5, windowMs: 10 * MIN }
/** Tries at a code, on top of Better Auth's own 3 wrong tries per code. */
const VERIFY_IP_RULE: RateLimitRule = { limit: 30, windowMs: 10 * MIN }
const VERIFY_EMAIL_RULE: RateLimitRule = { limit: 10, windowMs: 10 * MIN }
/** A phone refreshes about every 15 minutes; this is far above that, far below guessing. */
const REFRESH_IP_RULE: RateLimitRule = { limit: 60, windowMs: 10 * MIN }

async function limit(context: ApiContext, scope: string, id: string, rule: RateLimitRule) {
  const result = await checkRateLimit(
    context.rateLimit ?? fallbackRateLimit,
    rateLimitKey(scope, id),
    rule,
  )
  if (!result.ok) {
    throw new ORPCError('TOO_MANY_REQUESTS', {
      message: 'Too many attempts. Please wait and try again.',
      data: { retryAfterSeconds: retryAfterSeconds(result) },
    })
  }
}

const Email = z.string().trim().toLowerCase().pipe(z.email().max(254))

/**
 * Only what Better Auth needs from the phone's request: the user agent and Cloudflare's
 * address and place for the sign-in log. Never the Authorization header or cookies.
 */
function signInHeaders(headers: Headers): Headers {
  const out = new Headers()
  for (const name of ['user-agent', 'cf-connecting-ip', 'cf-ipcity', 'cf-ipcountry']) {
    const value = headers.get(name)
    if (value) out.set(name, value)
  }
  return out
}

/** The `mobile_session` id behind this request, or FORBIDDEN for a cookie session. */
function mobileIdOf(sessionId: string): string {
  if (!sessionId.startsWith(MOBILE_SESSION_PREFIX)) {
    throw new ORPCError('FORBIDDEN', { message: 'Only the mobile app signs in with tokens' })
  }
  return sessionId.slice(MOBILE_SESSION_PREFIX.length)
}

const tokenOutput = (t: {
  accessToken: string
  accessTokenExpiresAt: Date
  refreshToken: string
  refreshTokenExpiresAt: Date
}) => ({
  tokenType: 'Bearer' as const,
  accessToken: t.accessToken,
  accessTokenExpiresAt: t.accessTokenExpiresAt,
  refreshToken: t.refreshToken,
  refreshTokenExpiresAt: t.refreshTokenExpiresAt,
})

export const mobileAuthRouter = {
  /** Mobile sign-in, step 1: emails the same 6-digit code as the web login. */
  requestCode: base.input(z.object({ email: Email })).handler(async ({ context, input }) => {
    await limit(context, 'mobile-otp-send:ip', clientIp(context.headers), SEND_IP_RULE)
    await limit(context, 'mobile-otp-send:email', input.email, SEND_EMAIL_RULE)
    try {
      await context.auth.api.sendVerificationOTP({
        body: { email: input.email, type: 'sign-in' },
      })
    } catch {
      throw new ORPCError('SERVICE_UNAVAILABLE', {
        message: 'Could not send the code. Try again in a minute.',
      })
    }
    return { sent: true as const }
  }),

  /**
   * Mobile sign-in, step 2: the code is checked by Better Auth (a new email gets an account,
   * as on the web) and answered with an access + refresh token pair. A member of exactly one
   * store starts in it; otherwise `activeOrganizationId` is null and the app shows the stores.
   */
  verifyCode: base
    .input(
      z.object({
        email: Email,
        otp: z
          .string()
          .trim()
          .regex(/^\d{6}$/, 'Enter the 6-digit code'),
        deviceName: z.string().trim().max(100).optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      await limit(context, 'mobile-otp-verify:ip', clientIp(context.headers), VERIFY_IP_RULE)
      await limit(context, 'mobile-otp-verify:email', input.email, VERIFY_EMAIL_RULE)
      let signedIn: { token: string; user: { id: string; email: string; name: string } }
      try {
        signedIn = await context.auth.api.signInEmailOTP({
          body: { email: input.email, otp: input.otp },
          headers: signInHeaders(context.headers),
        })
      } catch {
        throw new ORPCError('UNAUTHORIZED', {
          message: 'That code did not work. Check it and try again.',
          data: { reason: 'invalid_code' },
        })
      }
      // Better Auth opened a cookie session (and wrote the sign-in log); the app gets tokens
      // instead, so that browser-style session is closed straight away.
      await closeBetterAuthSession(context.db, signedIn.token)
      const stores = (await mobileStoresOf(context.db, signedIn.user.id)).filter((s) => s.hasStore)
      const activeOrganizationId = stores.length === 1 ? (stores[0]?.organizationId ?? null) : null
      const tokens = await issueMobileSession(context.db, {
        userId: signedIn.user.id,
        deviceName: input.deviceName ?? null,
        activeOrganizationId,
      })
      return {
        ...tokenOutput(tokens),
        user: { id: signedIn.user.id, email: signedIn.user.email, name: signedIn.user.name },
        activeOrganizationId,
      }
    }),

  /**
   * Swaps the refresh token for a new pair; the old refresh token and access token stop
   * working. A refresh token used twice signs the phone out (`data.reason: refresh_reused`).
   */
  refresh: base
    .input(z.object({ refreshToken: z.string().min(1).max(200) }))
    .handler(async ({ context, input }) => {
      await limit(context, 'mobile-refresh:ip', clientIp(context.headers), REFRESH_IP_RULE)
      const result = await rotateMobileRefresh(context.db, input.refreshToken)
      if (!result.ok) {
        throw new ORPCError('UNAUTHORIZED', {
          message:
            result.reason === 'reused'
              ? 'This sign-in was used on another device. Sign in again.'
              : 'Sign in again',
          data: { reason: result.reason === 'reused' ? 'refresh_reused' : 'refresh_invalid' },
        })
      }
      context.log.set({ userId: result.userId })
      return tokenOutput(result.tokens)
    }),

  /** The app's Sign out: revokes this phone's tokens and forgets its push token. */
  signOut: protectedProcedure.handler(async ({ context }) => {
    const id = mobileIdOf(context.session.sessionId)
    await deleteMobilePush(context.db, id)
    await revokeMobileSession(context.db, { sessionId: id, userId: context.session.user.id })
    return { ok: true as const }
  }),

  /**
   * Saves this phone's Expo push token for new-order alerts (any store the member is in, if
   * their role may see orders). Called on every app start; a token moves off any older session.
   */
  registerPushToken: protectedProcedure
    .input(z.object({ token: ExpoPushTokenSchema, platform: MobilePushPlatformSchema }))
    .handler(async ({ context, input }) => {
      const id = mobileIdOf(context.session.sessionId)
      await registerMobilePushToken(context.db, { sessionId: id, ...input })
      return { ok: true as const }
    }),

  /** Forgets this phone's push token (notifications turned off on the phone); keeps the switches. */
  removePushToken: protectedProcedure.handler(async ({ context }) => {
    await removeMobilePushToken(context.db, mobileIdOf(context.session.sessionId))
    return { ok: true as const }
  }),

  /** Store tab: this phone's Order alerts, Sound and Only orders above, and whether it can get pushes. */
  pushSettings: protectedProcedure.handler(async ({ context }) =>
    mobilePushSettingsOf(context.db, mobileIdOf(context.session.sessionId)),
  ),

  /** Store tab: saves this phone's switches. */
  savePushSettings: protectedProcedure
    .input(MobilePushSettingsSchema)
    .handler(async ({ context, input }) => {
      const id = mobileIdOf(context.session.sessionId)
      await saveMobilePushSettings(context.db, id, input)
      return mobilePushSettingsOf(context.db, id)
    }),

  /** The stores this member can open, and which one the app is in now. */
  stores: protectedProcedure.handler(async ({ context }) => ({
    activeOrganizationId: context.session.activeOrganizationId,
    stores: await mobileStoresOf(context.db, context.session.user.id),
  })),

  /** Moves the app to another of the member's stores (the web's store switcher). */
  switchStore: protectedProcedure
    .input(z.object({ organizationId: z.string().min(1).max(200) }))
    .handler(async ({ context, input }) => {
      const id = mobileIdOf(context.session.sessionId)
      const result = await switchMobileStore(context.db, {
        sessionId: id,
        userId: context.session.user.id,
        organizationId: input.organizationId,
      })
      if (!result.ok && result.reason === 'not_member') {
        throw new ORPCError('FORBIDDEN', { message: 'Not a member of this store' })
      }
      if (!result.ok && result.reason === 'no_store') {
        throw new ORPCError('NOT_FOUND', { message: 'No store for this organization' })
      }
      if (!result.ok) throw new ORPCError('UNAUTHORIZED', { message: 'Sign in required' })
      return { activeOrganizationId: input.organizationId }
    }),
}
