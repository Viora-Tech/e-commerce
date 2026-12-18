import {
  authenticateMobileAccess,
  MOBILE_ACCESS_PREFIX,
  MOBILE_SESSION_PREFIX,
} from '@commerce/auth'
import { ORPCError, os } from '@orpc/server'
import type { ApiContext } from '../context'
import { type LogContext, procedureLog } from './logging'
import { remember } from './request-memo'

/** Public procedure. No session required. Every call logs one wide event (`procedureLog`). */
export const base = os.$context<ApiContext>().use(procedureLog)

type SessionUser = { id: string; email: string; name: string }
type Session = {
  user: SessionUser
  activeOrganizationId: string | null
  /** Better Auth's id for this browser's session (Account → Sessions marks it "This device"). */
  sessionId: string
}

/** What a handler behind `protectedProcedure` sees. */
export type SessionContext = ApiContext & { session: Session }

/**
 * The mobile app's access token, when the request carries one (`Authorization: Bearer kmm_at_…`).
 * Any other Authorization value is ignored here, so the cookie path is exactly as before.
 */
export function mobileAccessToken(headers: Headers): string | null {
  const value = headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1]
  return value?.startsWith(MOBILE_ACCESS_PREFIX) ? value : null
}

/**
 * The mobile app's sign-in, standing in for a cookie session: same user, same active store,
 * session id `mobile:<id>`. A bad token is refused outright (never falls back to a cookie);
 * `data.reason` says `access_expired` (refresh, then retry) or `invalid_token` (sign in again).
 */
async function mobileSession(context: ApiContext & LogContext, token: string): Promise<Session> {
  const found = await remember(context.memo, 'session', () =>
    authenticateMobileAccess(context.db, token),
  )
  if (!found.ok) {
    throw new ORPCError('UNAUTHORIZED', {
      message: found.reason === 'expired' ? 'Access token expired' : 'Sign in required',
      data: { reason: found.reason === 'expired' ? 'access_expired' : 'invalid_token' },
    })
  }
  const { identity } = found
  context.log.set({ userId: identity.user.id })
  return {
    user: identity.user,
    activeOrganizationId: identity.activeOrganizationId,
    sessionId: `${MOBILE_SESSION_PREFIX}${identity.sessionId}`,
  }
}

/** The cookie session (or the mobile app's token) of the merchant making this request, or UNAUTHORIZED. */
async function cookieSession(context: ApiContext & LogContext): Promise<Session> {
  const token = mobileAccessToken(context.headers)
  if (token) return mobileSession(context, token)
  const s = await remember(context.memo, 'session', () =>
    context.auth.api.getSession({ headers: context.headers }),
  )
  if (!s) throw new ORPCError('UNAUTHORIZED', { message: 'Sign in required' })
  context.log.set({ userId: s.user.id })
  return {
    user: { id: s.user.id, email: s.user.email, name: s.user.name },
    activeOrganizationId:
      (s.session as { activeOrganizationId?: string | null }).activeOrganizationId ?? null,
    sessionId: s.session.id,
  }
}

/**
 * Requires a signed-in merchant. Adds `session` to the context. Access tokens never pass:
 * account, sign-in and store-picking procedures are for people only.
 */
export const protectedProcedure = base.use(async ({ context, next }) => {
  if (context.apiPrincipal) {
    throw new ORPCError('FORBIDDEN', { message: 'Access tokens cannot use this' })
  }
  return next({ context: { session: await cookieSession(context) } })
})

/**
 * The base of store procedures (`can`, `canAny`, `canDetached`): a signed-in merchant, or an
 * access token whose member stands in for the session. `store.ts` then caps a token to its
 * areas and refuses it on procedures that name no permission.
 */
export const memberProcedure = base.use(async ({ context, next }) => {
  const p = context.apiPrincipal
  if (!p) return next({ context: { session: await cookieSession(context) } })
  context.log.set({ userId: p.userId, grantId: p.grantId })
  const session: Session = {
    user: { id: p.userId, email: p.email, name: p.userName },
    activeOrganizationId: p.organizationId,
    sessionId: `api:${p.grantId}`,
  }
  return next({ context: { session } })
})
