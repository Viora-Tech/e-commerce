/** SOURCE OF TRUTH: the merchant's own X developer keys — WHAT: save (secret encrypted) and remove the Client ID and Client Secret of the store's X app / WHY: X bills the app owner per post, so each store connects X through its own developer account and pays X directly (owner, 29 Nov 2026) */
import { encryptSecret } from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { z } from 'zod'
import { patchSocialSettings } from './settings'

export const SocialXKeysSchema = z.object({
  clientId: z.string().trim().min(10).max(200),
  clientSecret: z.string().trim().min(10).max(500),
})
export type SocialXKeysInput = z.infer<typeof SocialXKeysSchema>

/** The OAuth 2.0 callback the merchant enters in their X app (the connect route comes with the X connector). */
export const socialXCallbackUrl = (adminUrl: string) =>
  `${adminUrl.replace(/\/$/, '')}/api/apps/social/x/callback`

/** The scopes the X connect asks for: post, upload media, read the profile, stay signed in. */
export const SOCIAL_X_SCOPES = [
  'tweet.write',
  'tweet.read',
  'media.write',
  'users.read',
  'offline.access',
] as const

export async function saveSocialXKeys(
  tx: StoreTx,
  storeId: string,
  input: SocialXKeysInput,
  settingsSecret: string,
) {
  const keys = SocialXKeysSchema.parse(input)
  return patchSocialSettings(tx, storeId, {
    xClientId: keys.clientId,
    xClientSecretEnc: encryptSecret(keys.clientSecret, settingsSecret),
  })
}

export async function removeSocialXKeys(tx: StoreTx, storeId: string) {
  return patchSocialSettings(tx, storeId, { xClientId: null, xClientSecretEnc: null })
}
