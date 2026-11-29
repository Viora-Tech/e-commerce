/** SOURCE OF TRUTH: Social posting store settings — WHAT: the switches kept in `store.apps.settings.social` and the Installed apps state / WHY: written field by field so a missing key never fills defaults over a merchant's choice */
import {
  appSettingsOf,
  lockStoreApps,
  parseAppsSettings,
  storeAppsRow,
  withAppSettings,
} from '@commerce/core'
import { type StoreTx, store } from '@commerce/db'
import type { AppSetupState } from '@commerce/plugins'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { SOCIAL_ID } from './ids'

/**
 * Store-wide switches. `connectedAccounts` and `problem` are a cache the app writes when an
 * account is connected, removed or loses access, so `setupState` (which only sees settings)
 * can say Connected, Needs setup or Error.
 */
export const SocialSettingsSchema = z.object({
  brandVoice: z.string().trim().max(500).catch(''),
  language: z.enum(['en', 'hi', 'hinglish']).catch('en'),
  defaultHashtags: z.array(z.string().trim().min(1).max(60)).max(30).catch([]),
  utm: z.boolean().catch(true),
  approveFirst: z.boolean().catch(false),
  connectedAccounts: z.number().int().min(0).catch(0),
  problem: z.string().max(300).nullable().catch(null),
})
export type SocialSettings = z.infer<typeof SocialSettingsSchema>

export function parseSocialSettings(raw: unknown): SocialSettings {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return SocialSettingsSchema.parse({
    brandVoice: o.brandVoice,
    language: o.language,
    defaultHashtags: o.defaultHashtags,
    utm: o.utm,
    approveFirst: o.approveFirst,
    connectedAccounts: o.connectedAccounts,
    problem: o.problem,
  })
}

/** Connected once an account is saved; Error while one has lost access. */
export function socialSetupState(raw: unknown): AppSetupState {
  const s = parseSocialSettings(raw)
  return { connected: s.connectedAccounts > 0, problem: s.problem }
}

export async function loadSocialState(
  tx: StoreTx,
  storeId: string,
): Promise<{ installed: boolean; settings: SocialSettings }> {
  const apps = parseAppsSettings((await storeAppsRow(tx, storeId)).apps)
  return {
    installed: apps.installed.includes(SOCIAL_ID),
    settings: parseSocialSettings(appSettingsOf(apps, SOCIAL_ID)),
  }
}

/** Merge `patch` into the settings, holding the `store.apps` lock as every writer must. */
export async function patchSocialSettings(
  tx: StoreTx,
  storeId: string,
  patch: Partial<SocialSettings>,
): Promise<SocialSettings> {
  const apps = await lockStoreApps(tx, storeId)
  const next = parseSocialSettings({
    ...parseSocialSettings(appSettingsOf(apps, SOCIAL_ID)),
    ...patch,
  })
  await tx
    .update(store)
    .set({ apps: withAppSettings(apps, SOCIAL_ID, next) })
    .where(eq(store.id, storeId))
  return next
}
