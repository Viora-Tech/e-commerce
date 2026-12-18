/**
 * Token sign-in for the merchant mobile app. The web admin keeps its Better Auth cookie; the
 * app gets a short-lived access token (sent as `Authorization: Bearer kmm_at_…`) and a
 * long-lived refresh token that is swapped for a new pair on every use.
 *
 * - Both tokens are 32 random bytes; only their SHA-256 is stored, and a found hash is compared
 *   again in constant time.
 * - One `mobile_session` row per signed-in phone carries the current access hash and the store
 *   the app works in. Its refresh tokens are its "family" (`mobile_refresh_token`): only the
 *   newest unused one works. A used one presented again means somebody copied it, so the whole
 *   session is revoked and both the thief and the phone must sign in again.
 * - Platform-level like Better Auth's own tables (no store_id, no RLS): these take the plain Db.
 * - Never log a token. Errors and results carry reasons, not tokens.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { authSchema, type Db, organizationMembership } from '@commerce/db'
import { and, eq, gt, isNull, lt, ne, sql } from 'drizzle-orm'

export const MOBILE_ACCESS_PREFIX = 'kmm_at_'
export const MOBILE_REFRESH_PREFIX = 'kmm_rt_'
/** Session ids the API sees for an app sign-in (`context.session.sessionId`). */
export const MOBILE_SESSION_PREFIX = 'mobile:'

/** An access token works for 15 minutes; the app refreshes when it runs out. */
export const MOBILE_ACCESS_TTL_MS = 15 * 60 * 1000
/** A refresh token works for 60 days; each refresh starts a new 60 days. */
export const MOBILE_REFRESH_TTL_MS = 60 * 24 * 60 * 60 * 1000
/** `last_used_at` is written at most this often, not on every request. */
const LAST_USED_EVERY_MS = 5 * 60 * 1000

const { mobileSession, mobileRefreshToken, session, user } = authSchema

export type MobileTokens = {
  sessionId: string
  accessToken: string
  accessTokenExpiresAt: Date
  refreshToken: string
  refreshTokenExpiresAt: Date
}

export type MobileIdentity = {
  /** `mobile_session.id` (without the `mobile:` prefix). */
  sessionId: string
  user: { id: string; email: string; name: string }
  activeOrganizationId: string | null
}

const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex')

const newToken = (prefix: string) => `${prefix}${randomBytes(32).toString('base64url')}`

/** A well-formed token of this kind: prefix plus 43 base64url characters (32 bytes). */
const shaped = (token: string, prefix: string) =>
  token.length === prefix.length + 43 &&
  token.startsWith(prefix) &&
  /^[A-Za-z0-9_-]+$/.test(token.slice(prefix.length))

/** Constant-time check that a stored hash is the hash of what was sent. */
function sameHash(storedHex: string, computedHex: string): boolean {
  const a = Buffer.from(storedHex, 'hex')
  const b = Buffer.from(computedHex, 'hex')
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b)
}

/** `mobile:<id>` for the API session; `null` when the id is a cookie session's. */
export function mobileSessionIdOf(sessionId: string): string | null {
  return sessionId.startsWith(MOBILE_SESSION_PREFIX)
    ? sessionId.slice(MOBILE_SESSION_PREFIX.length)
    : null
}

/** Starts a mobile session for a member who just proved their email (OTP). */
export async function issueMobileSession(
  db: Db,
  input: { userId: string; deviceName?: string | null; activeOrganizationId?: string | null },
  now: Date = new Date(),
): Promise<MobileTokens> {
  const id = randomUUID()
  const accessToken = newToken(MOBILE_ACCESS_PREFIX)
  const refreshToken = newToken(MOBILE_REFRESH_PREFIX)
  const accessTokenExpiresAt = new Date(now.getTime() + MOBILE_ACCESS_TTL_MS)
  const refreshTokenExpiresAt = new Date(now.getTime() + MOBILE_REFRESH_TTL_MS)
  await db.transaction(async (tx) => {
    await tx.insert(mobileSession).values({
      id,
      userId: input.userId,
      deviceName: input.deviceName?.trim().slice(0, 100) || null,
      activeOrganizationId: input.activeOrganizationId ?? null,
      accessTokenHash: sha256Hex(accessToken),
      accessExpiresAt: accessTokenExpiresAt,
      expiresAt: refreshTokenExpiresAt,
      createdAt: now,
      lastUsedAt: now,
      reauthenticatedAt: now,
    })
    await tx.insert(mobileRefreshToken).values({
      tokenHash: sha256Hex(refreshToken),
      sessionId: id,
      expiresAt: refreshTokenExpiresAt,
      createdAt: now,
    })
  })
  return { sessionId: id, accessToken, accessTokenExpiresAt, refreshToken, refreshTokenExpiresAt }
}

export type AccessCheck =
  | { ok: true; identity: MobileIdentity }
  | { ok: false; reason: 'invalid' | 'expired' }

/**
 * Who an access token belongs to. `expired` tells the app to refresh; `invalid` (unknown,
 * malformed, revoked, or replaced by a refresh) means sign in again.
 */
export async function authenticateMobileAccess(
  db: Db,
  token: string,
  now: Date = new Date(),
): Promise<AccessCheck> {
  if (!shaped(token, MOBILE_ACCESS_PREFIX)) return { ok: false, reason: 'invalid' }
  const hash = sha256Hex(token)
  const [row] = await db
    .select({
      id: mobileSession.id,
      hash: mobileSession.accessTokenHash,
      accessExpiresAt: mobileSession.accessExpiresAt,
      revokedAt: mobileSession.revokedAt,
      lastUsedAt: mobileSession.lastUsedAt,
      activeOrganizationId: mobileSession.activeOrganizationId,
      userId: user.id,
      email: user.email,
      name: user.name,
    })
    .from(mobileSession)
    .innerJoin(user, eq(user.id, mobileSession.userId))
    .where(eq(mobileSession.accessTokenHash, hash))
    .limit(1)
  if (!row?.hash || !sameHash(row.hash, hash) || row.revokedAt) {
    return { ok: false, reason: 'invalid' }
  }
  if (!row.accessExpiresAt || row.accessExpiresAt.getTime() <= now.getTime()) {
    return { ok: false, reason: 'expired' }
  }
  if (now.getTime() - row.lastUsedAt.getTime() > LAST_USED_EVERY_MS) {
    await db.update(mobileSession).set({ lastUsedAt: now }).where(eq(mobileSession.id, row.id))
  }
  return {
    ok: true,
    identity: {
      sessionId: row.id,
      user: { id: row.userId, email: row.email, name: row.name },
      activeOrganizationId: row.activeOrganizationId,
    },
  }
}

export type RefreshResult =
  | { ok: true; tokens: MobileTokens; userId: string }
  | { ok: false; reason: 'invalid' | 'expired' | 'reused' }

/**
 * Swaps a refresh token for a new access + refresh pair. The old refresh token is spent and
 * the old access token stops working. A spent refresh token presented again revokes the whole
 * session (`reused`). The row lock makes two refreshes with one token run one after the other,
 * so the second is always seen as reuse: the app must never refresh twice at once.
 */
export async function rotateMobileRefresh(
  db: Db,
  token: string,
  now: Date = new Date(),
): Promise<RefreshResult> {
  if (!shaped(token, MOBILE_REFRESH_PREFIX)) return { ok: false, reason: 'invalid' }
  const hash = sha256Hex(token)
  return db.transaction(async (tx): Promise<RefreshResult> => {
    const [row] = await tx
      .select({
        hash: mobileRefreshToken.tokenHash,
        sessionId: mobileRefreshToken.sessionId,
        expiresAt: mobileRefreshToken.expiresAt,
        usedAt: mobileRefreshToken.usedAt,
      })
      .from(mobileRefreshToken)
      .where(eq(mobileRefreshToken.tokenHash, hash))
      .for('update')
    if (!row || !sameHash(row.hash, hash)) return { ok: false, reason: 'invalid' }
    const [session] = await tx
      .select({ userId: mobileSession.userId, revokedAt: mobileSession.revokedAt })
      .from(mobileSession)
      .where(eq(mobileSession.id, row.sessionId))
      .for('update')
    if (!session || session.revokedAt) return { ok: false, reason: 'invalid' }
    if (row.usedAt) {
      await revokeRow(tx, row.sessionId, 'refresh_reused', now)
      return { ok: false, reason: 'reused' }
    }
    if (row.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: 'expired' }

    const accessToken = newToken(MOBILE_ACCESS_PREFIX)
    const refreshToken = newToken(MOBILE_REFRESH_PREFIX)
    const accessTokenExpiresAt = new Date(now.getTime() + MOBILE_ACCESS_TTL_MS)
    const refreshTokenExpiresAt = new Date(now.getTime() + MOBILE_REFRESH_TTL_MS)
    await tx
      .update(mobileRefreshToken)
      .set({ usedAt: now })
      .where(eq(mobileRefreshToken.tokenHash, hash))
    await tx.insert(mobileRefreshToken).values({
      tokenHash: sha256Hex(refreshToken),
      sessionId: row.sessionId,
      expiresAt: refreshTokenExpiresAt,
      createdAt: now,
    })
    // Spent tokens are kept until they would have expired (that long a reuse is still caught),
    // then dropped so a busy phone's family does not grow without end.
    await tx
      .delete(mobileRefreshToken)
      .where(
        and(eq(mobileRefreshToken.sessionId, row.sessionId), lt(mobileRefreshToken.expiresAt, now)),
      )
    await tx
      .update(mobileSession)
      .set({
        accessTokenHash: sha256Hex(accessToken),
        accessExpiresAt: accessTokenExpiresAt,
        expiresAt: refreshTokenExpiresAt,
        lastUsedAt: now,
      })
      .where(eq(mobileSession.id, row.sessionId))
    return {
      ok: true,
      userId: session.userId,
      tokens: {
        sessionId: row.sessionId,
        accessToken,
        accessTokenExpiresAt,
        refreshToken,
        refreshTokenExpiresAt,
      },
    }
  })
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

async function revokeRow(db: Db | Tx, sessionId: string, reason: string, now: Date) {
  await db
    .update(mobileSession)
    .set({ revokedAt: now, revokedReason: reason, accessTokenHash: null, accessExpiresAt: null })
    .where(and(eq(mobileSession.id, sessionId), isNull(mobileSession.revokedAt)))
}

/** Signs one phone out (the app's Sign out). Only the member's own session; false if none. */
export async function revokeMobileSession(
  db: Db,
  input: { sessionId: string; userId: string; reason?: string },
  now: Date = new Date(),
): Promise<boolean> {
  const rows = await db
    .update(mobileSession)
    .set({
      revokedAt: now,
      revokedReason: input.reason ?? 'sign_out',
      accessTokenHash: null,
      accessExpiresAt: null,
    })
    .where(
      and(
        eq(mobileSession.id, input.sessionId),
        eq(mobileSession.userId, input.userId),
        isNull(mobileSession.revokedAt),
      ),
    )
    .returning({ id: mobileSession.id })
  return rows.length > 0
}

/** Account → "Sign out other devices": every phone of the member, but `exceptSessionId`. */
export async function revokeMobileSessionsForUser(
  db: Db,
  input: { userId: string; exceptSessionId?: string | null },
  now: Date = new Date(),
): Promise<number> {
  const rows = await db
    .update(mobileSession)
    .set({
      revokedAt: now,
      revokedReason: 'signed_out_everywhere',
      accessTokenHash: null,
      accessExpiresAt: null,
    })
    .where(
      and(
        eq(mobileSession.userId, input.userId),
        isNull(mobileSession.revokedAt),
        input.exceptSessionId ? ne(mobileSession.id, input.exceptSessionId) : undefined,
      ),
    )
    .returning({ id: mobileSession.id })
  return rows.length
}

/**
 * Closes the browser-style session Better Auth opened while checking the app's email code
 * (the app gets tokens instead). By the session token Better Auth returned.
 */
export async function closeBetterAuthSession(db: Db, sessionToken: string): Promise<void> {
  await db.delete(session).where(eq(session.token, sessionToken))
}

export type MobileStore = {
  organizationId: string
  name: string
  slug: string
  logo: string | null
  role: string
  hasStore: boolean
}

/** The member's stores, as the web admin's store picker lists them (Better Auth organizations). */
export async function mobileStoresOf(db: Db, userId: string): Promise<MobileStore[]> {
  const rows = await db.execute<{
    organization_id: string
    name: string
    slug: string
    logo: string | null
    role: string
    store_id: string | null
  }>(
    sql`select o.id as organization_id, o.name, o.slug, o.logo, m.role,
          resolve_store_for_organization(o.id) as store_id
        from member m join organization o on o.id = m.organization_id
        where m.user_id = ${userId}
        order by o.name`,
  )
  return rows.map((r) => ({
    organizationId: r.organization_id,
    name: r.name,
    slug: r.slug,
    logo: r.logo,
    role: r.role,
    hasStore: r.store_id !== null,
  }))
}

/**
 * Moves the app to another of the member's stores, with the web admin's membership check
 * (`organizationMembership`). `not_member`, `no_store`, or `signed_out` when the session is gone.
 */
export async function switchMobileStore(
  db: Db,
  input: { sessionId: string; userId: string; organizationId: string },
): Promise<{ ok: true } | { ok: false; reason: 'not_member' | 'no_store' | 'signed_out' }> {
  const found = await organizationMembership(db, input.organizationId, input.userId)
  if (!found) return { ok: false, reason: 'not_member' }
  if (!found.storeId) return { ok: false, reason: 'no_store' }
  const moved = await setMobileActiveOrganization(db, input)
  return moved ? { ok: true } : { ok: false, reason: 'signed_out' }
}

/** Moves the app to another store. The caller checks membership first. */
export async function setMobileActiveOrganization(
  db: Db,
  input: { sessionId: string; userId: string; organizationId: string | null },
): Promise<boolean> {
  const rows = await db
    .update(mobileSession)
    .set({ activeOrganizationId: input.organizationId })
    .where(
      and(
        eq(mobileSession.id, input.sessionId),
        eq(mobileSession.userId, input.userId),
        isNull(mobileSession.revokedAt),
      ),
    )
    .returning({ id: mobileSession.id })
  return rows.length > 0
}

/** Step-up for the app: how long ago this mobile session last re-verified; null when gone. */
export async function mobileStepUpAgeMs(
  db: Db,
  sessionId: string,
  now: Date = new Date(),
): Promise<number | null> {
  const [row] = await db
    .select({ at: mobileSession.reauthenticatedAt })
    .from(mobileSession)
    .where(
      and(
        eq(mobileSession.id, sessionId),
        isNull(mobileSession.revokedAt),
        gt(mobileSession.expiresAt, now),
      ),
    )
  if (!row) return null
  return now.getTime() - row.at.getTime()
}

/** Step-up stamp for the app's session; scoped to the member like `markReauthenticated`. */
export async function markMobileReauthenticated(
  db: Db,
  input: { sessionId: string; userId: string },
  now: Date = new Date(),
): Promise<boolean> {
  const rows = await db
    .update(mobileSession)
    .set({ reauthenticatedAt: now })
    .where(
      and(
        eq(mobileSession.id, input.sessionId),
        eq(mobileSession.userId, input.userId),
        isNull(mobileSession.revokedAt),
      ),
    )
    .returning({ id: mobileSession.id })
  return rows.length > 0
}
