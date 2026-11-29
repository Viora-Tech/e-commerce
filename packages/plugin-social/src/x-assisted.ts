/** SOURCE OF TRUTH: the free X account — WHAT: add X to a store without API keys (one account row with login `x_assisted`) / WHY: by default the merchant taps Post on X from a filled link, so X needs no developer app and costs nothing */
import { encryptSecret } from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { z } from 'zod'
import { refreshSocialSetup } from './connect'
import { socialAccount } from './schema'

/** The X handle is optional: it only names the account in the admin and the preview. */
export const SocialXAssistedSchema = z.object({
  handle: z
    .string()
    .trim()
    .max(16)
    .transform((h) => h.replace(/^@+/, ''))
    .refine((h) => h === '' || /^\w{1,15}$/.test(h), 'An X handle has letters, numbers and _')
    .default(''),
})
export type SocialXAssistedInput = z.input<typeof SocialXAssistedSchema>

/** The one free X account per store (`external_id` is fixed, so adding it twice updates it). */
const ASSISTED_ID = 'assisted'

/** Add (or rename) the store's free X account; returns its id. */
export async function saveAssistedXAccount(
  tx: StoreTx,
  storeId: string,
  raw: SocialXAssistedInput,
  opts: { settingsSecret: string; connectedBy: string | null; now?: Date },
): Promise<string | null> {
  const { handle } = SocialXAssistedSchema.parse(raw)
  const now = opts.now ?? new Date()
  const values = {
    login: 'x_assisted' as const,
    name: handle ? `@${handle}` : 'X',
    username: handle || null,
    // No token: the column holds an encrypted marker so key rotation reads every row alike.
    tokenEnc: encryptSecret('x-assisted', opts.settingsSecret),
    status: 'connected' as const,
    statusMessage: null,
    connectedBy: opts.connectedBy,
    updatedAt: now,
  }
  const [row] = await tx
    .insert(socialAccount)
    .values({ storeId, network: 'x', externalId: ASSISTED_ID, ...values })
    .onConflictDoUpdate({
      target: [socialAccount.storeId, socialAccount.network, socialAccount.externalId],
      set: values,
    })
    .returning({ id: socialAccount.id })
  await refreshSocialSetup(tx, storeId)
  return row?.id ?? null
}
