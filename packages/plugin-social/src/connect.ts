/** SOURCE OF TRUTH: Social posting's Meta connect, saved — WHAT: the accounts found by `discoverSocialAccounts` saved with encrypted tokens, the `meta_social` platform account linked, and the Installed apps state refreshed / WHY: tokens never leave the server, and posts held for a lost account resume once it is back */
import { encryptSecret, linkPlatformAccount } from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { SocialDiscovery } from './meta-connect'
import { socialAccount } from './schema'
import { patchSocialSettings } from './settings'

/** Platform account kind for the connecting Facebook user (deauthorize / data deletion). */
export const META_SOCIAL_PLATFORM = 'meta_social' as const

/** What the admin sends after the popup: the code `FB.login` returned. */
export const SocialConnectSchema = z.object({ code: z.string().trim().min(10).max(1000) })

/**
 * Step 3: save every discovered account (the merchant already picked them in Meta's popup),
 * tokens encrypted; an account connected again gets its new token and back to `connected`.
 * Posts held while it needed reconnecting are due again. Links the `meta_social` platform
 * account for Meta's callbacks and refreshes the Installed apps state.
 */
export async function saveSocialAccounts(
  tx: StoreTx,
  storeId: string,
  discovery: SocialDiscovery,
  opts: { settingsSecret: string; connectedBy: string | null; now?: Date },
): Promise<string[]> {
  const now = opts.now ?? new Date()
  const ids: string[] = []
  for (const a of discovery.accounts) {
    const values = {
      pageId: a.pageId,
      name: a.name,
      username: a.username,
      avatarUrl: a.avatarUrl,
      tokenEnc: encryptSecret(a.token, opts.settingsSecret),
      tokenExpiresAt: null,
      status: 'connected' as const,
      statusMessage: null,
      metaUserId: discovery.metaUserId || null,
      connectedBy: opts.connectedBy,
      updatedAt: now,
    }
    const [row] = await tx
      .insert(socialAccount)
      .values({ storeId, network: a.network, externalId: a.externalId, ...values })
      .onConflictDoUpdate({
        target: [socialAccount.storeId, socialAccount.network, socialAccount.externalId],
        set: values,
      })
      .returning({ id: socialAccount.id })
    if (row) ids.push(row.id)
  }
  if (ids.length) {
    // Held while the account lost access (`due_at` null): due again now.
    await tx.execute(sql`
      update social_post_target set due_at = ${now.toISOString()}, error_code = null, error_message = null,
        updated_at = ${now.toISOString()}
      where status = 'scheduled' and due_at is null and error_code = 'token_invalid'
        and account_id in (${sql.join(
          ids.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})`)
  }
  if (discovery.metaUserId) {
    await linkPlatformAccount({ tx, storeId }, META_SOCIAL_PLATFORM, discovery.metaUserId, {}, now)
  }
  await refreshSocialSetup(tx, storeId)
  return ids
}

/** Recount connected accounts and any account that lost access, for `setupState`. */
export async function refreshSocialSetup(tx: StoreTx, storeId: string): Promise<void> {
  const rows = await tx
    .select({ status: socialAccount.status, message: socialAccount.statusMessage })
    .from(socialAccount)
  const broken = rows.find((r) => r.status !== 'connected')
  await patchSocialSettings(tx, storeId, {
    connectedAccounts: rows.filter((r) => r.status === 'connected').length,
    problem: broken ? (broken.message ?? 'An account needs connecting again') : null,
  })
}
