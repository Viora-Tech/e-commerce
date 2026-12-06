/** SOURCE OF TRUTH: Social posting accounts — WHAT: list connected accounts without tokens, disconnect one, mark one as needing reconnecting, and forget a Facebook user when Meta says so / WHY: tokens never reach the admin, and access Meta revoked is gone from every store at once */
import {
  type CipherColumn,
  decryptSecret,
  insertOutboxEvent,
  unlinkPlatformAccount,
} from '@commerce/core'
import { type Db, type StoreTx, storesForPlatformAccount, withStore } from '@commerce/db'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { META_SOCIAL_PLATFORM, refreshSocialSetup } from './connect'
import { type SocialMessageCode, socialMessage } from './copy'
import { postStatusFrom } from './rollup'
import { type SocialAccountRow, socialAccount, socialPost, socialPostTarget } from './schema'

/** `social_account.token_enc` is one `encryptSecret` blob per row (`bun run rotate-secrets`). */
export const SOCIAL_CIPHER_COLUMNS: CipherColumn[] = [
  { label: 'social posting account tokens', table: 'social_account', column: 'token_enc' },
]

/** What the admin may see of an account: never the token. */
export type PublicSocialAccount = Omit<SocialAccountRow, 'tokenEnc' | 'storeId'>

function publicSocialAccount(a: SocialAccountRow): PublicSocialAccount {
  const { tokenEnc: _token, storeId: _store, ...rest } = a
  return rest
}

export async function listSocialAccounts(tx: StoreTx): Promise<PublicSocialAccount[]> {
  const rows = await tx.select().from(socialAccount).orderBy(socialAccount.createdAt)
  return rows.map(publicSocialAccount)
}

export function socialAccountToken(a: Pick<SocialAccountRow, 'tokenEnc'>, settingsSecret: string) {
  return decryptSecret(a.tokenEnc, settingsSecret)
}

/** Scheduled posts for these accounts will not go: cancelled, with the reason. */
async function cancelScheduled(tx: StoreTx, accountIds: string[], code: SocialMessageCode) {
  if (!accountIds.length) return
  const now = new Date()
  const rows = await tx
    .update(socialPostTarget)
    .set({
      status: 'cancelled',
      errorCode: code,
      errorMessage: socialMessage(code),
      updatedAt: now,
    })
    .where(
      and(
        inArray(socialPostTarget.accountId, accountIds),
        inArray(socialPostTarget.status, ['scheduled', 'publishing', 'ready_manual']),
      ),
    )
    .returning({ postId: socialPostTarget.postId })
  await rollUpPosts(
    tx,
    rows.map((r) => r.postId),
  )
}

/** Disconnect one account: its scheduled posts are cancelled, its token dropped. */
export async function disconnectSocialAccount(
  tx: StoreTx,
  storeId: string,
  accountId: string,
): Promise<boolean> {
  await cancelScheduled(tx, [accountId], 'account_removed')
  const gone = await tx
    .delete(socialAccount)
    .where(eq(socialAccount.id, accountId))
    .returning({ id: socialAccount.id })
  const [left] = await tx.select({ n: sql<number>`count(*)::int` }).from(socialAccount)
  if (Number(left?.n ?? 0) === 0) await unlinkPlatformAccount({ tx, storeId }, META_SOCIAL_PLATFORM)
  await refreshSocialSetup(tx, storeId)
  return gone.length > 0
}

/** The token stopped working (Meta error 190): hold its posts until it is connected again. */
export async function markNeedsReconnect(
  tx: StoreTx,
  storeId: string,
  accountId: string,
  code: SocialMessageCode = 'token_invalid',
): Promise<void> {
  await tx
    .update(socialAccount)
    .set({ status: 'needs_reconnect', statusMessage: socialMessage(code), updatedAt: new Date() })
    .where(eq(socialAccount.id, accountId))
  await refreshSocialSetup(tx, storeId)
}

/**
 * Meta's deauthorize or data deletion callback named this Facebook user: on every store they
 * connected Social posting for, their accounts are deleted (tokens dropped), scheduled posts
 * cancelled, and `meta.access_removed` written. Returns how many stores were affected.
 */
export async function forgetSocialMetaUser(db: Db, userId: string): Promise<number> {
  const stores = await storesForPlatformAccount(db, META_SOCIAL_PLATFORM, userId)
  for (const storeId of stores) {
    await withStore(db, storeId, async (tx) => {
      const accounts = await tx
        .select({ id: socialAccount.id })
        .from(socialAccount)
        .where(eq(socialAccount.metaUserId, userId))
      const ids = accounts.map((a) => a.id)
      await cancelScheduled(tx, ids, 'account_removed')
      if (ids.length) await tx.delete(socialAccount).where(inArray(socialAccount.id, ids))
      await unlinkPlatformAccount({ tx, storeId }, META_SOCIAL_PLATFORM)
      await refreshSocialSetup(tx, storeId)
      await insertOutboxEvent(tx, storeId, 'meta.access_removed', {
        platform: META_SOCIAL_PLATFORM,
      })
    })
  }
  return stores.length
}

/** Recompute each post's status from its targets (`postStatusFrom`). */
export async function rollUpPosts(tx: StoreTx, postIds: readonly string[]): Promise<void> {
  for (const postId of new Set(postIds)) {
    const [post] = await tx
      .select({ status: socialPost.status })
      .from(socialPost)
      .where(eq(socialPost.id, postId))
    if (!post) continue
    const targets = await tx
      .select({ status: socialPostTarget.status })
      .from(socialPostTarget)
      .where(eq(socialPostTarget.postId, postId))
    const next = postStatusFrom(
      targets.map((t) => t.status),
      post.status,
    )
    if (next !== post.status) {
      await tx
        .update(socialPost)
        .set({ status: next, updatedAt: new Date() })
        .where(eq(socialPost.id, postId))
    }
  }
}

/** Targets held for an account that never came back within 7 days fail, in plain words. */
export async function failLongHeldTargets(tx: StoreTx, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - 7 * 24 * 60 * 60_000)
  const rows = await tx
    .update(socialPostTarget)
    .set({
      status: 'failed',
      errorCode: 'token_invalid',
      errorMessage: socialMessage('token_invalid'),
      updatedAt: now,
    })
    .where(
      and(
        eq(socialPostTarget.status, 'scheduled'),
        isNull(socialPostTarget.dueAt),
        // Only targets held for a lost account; ones waiting for a caption or approval stay.
        eq(socialPostTarget.errorCode, 'token_invalid'),
        sql`${socialPostTarget.updatedAt} < ${cutoff.toISOString()}`,
      ),
    )
    .returning({ postId: socialPostTarget.postId })
  await rollUpPosts(
    tx,
    rows.map((r) => r.postId),
  )
  return rows.length
}
