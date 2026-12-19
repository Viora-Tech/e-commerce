/** SOURCE OF TRUTH: Social posting automations, saved — WHAT: list, save (one new-product and one weekly routine per store in the MVP) and delete the merchant's automations, with their accounts checked / WHY: the API (and the UI later) go through one checked path; a saved routine is planned again on the next sweep */
import { CommerceError } from '@commerce/core/errors'
import type { StoreTx } from '@commerce/db'
import { and, eq, inArray, ne } from 'drizzle-orm'
import { type AutomationInput, AutomationInputSchema, postsPerDayFor } from './automation-rules'
import { parseCaptionStyle } from './caption-template'
import type { SocialMessageCode } from './copy'
import { type SocialAutomationRow, socialAccount, socialAutomation } from './schema'

export class SocialAutomationError extends CommerceError {
  constructor(override readonly code: SocialMessageCode) {
    super(code, code)
  }
}

/** An automation as the admin sees it, caption style filled in. */
const publicAutomation = (row: SocialAutomationRow) => ({
  ...row,
  postsPerDay: postsPerDayFor(row.kind, row.postsPerDay),
  captionStyle: parseCaptionStyle(row.captionStyle),
})
export type PublicSocialAutomation = ReturnType<typeof publicAutomation>

export async function listSocialAutomations(tx: StoreTx): Promise<PublicSocialAutomation[]> {
  const rows = await tx.select().from(socialAutomation).orderBy(socialAutomation.createdAt)
  return rows.map(publicAutomation)
}

/**
 * Create (no `id`) or update one automation. A second automation of the same kind is refused
 * in the MVP; accounts must belong to the store. Saving a routine clears `next_run_at`, so the
 * next sweep plans it with the new days and times (posts it already made today count).
 */
export async function saveSocialAutomation(
  tx: StoreTx,
  storeId: string,
  raw: AutomationInput,
  id: string | null = null,
  now = new Date(),
): Promise<PublicSocialAutomation> {
  const input = AutomationInputSchema.parse(raw)
  const [same] = await tx
    .select({ id: socialAutomation.id })
    .from(socialAutomation)
    .where(
      id
        ? and(eq(socialAutomation.kind, input.kind), ne(socialAutomation.id, id))
        : eq(socialAutomation.kind, input.kind),
    )
    .limit(1)
  if (same) throw new SocialAutomationError('automation_exists')
  if (input.accountIds.length) {
    const found = await tx
      .select({ id: socialAccount.id })
      .from(socialAccount)
      .where(inArray(socialAccount.id, input.accountIds))
    if (found.length !== new Set(input.accountIds).size) {
      throw new SocialAutomationError('account_removed')
    }
  }
  const values = {
    kind: input.kind,
    enabled: input.enabled,
    accountIds: [...new Set(input.accountIds)],
    networks: [...new Set(input.networks)],
    approveFirst: input.approveFirst,
    delayMinutes: input.delayMinutes,
    days: [...new Set(input.days)].sort(),
    windowFrom: input.windowFrom,
    windowTo: input.windowTo,
    productSource: input.productSource,
    collectionId: input.productSource === 'collection' ? input.collectionId : null,
    skipSoldOut: input.skipSoldOut,
    noRepeatDays: input.noRepeatDays,
    postsPerDay: postsPerDayFor(input.kind, input.postsPerDay),
    captionStyle: parseCaptionStyle(input.captionStyle),
    nextRunAt: null,
    updatedAt: now,
  }
  const [row] = id
    ? await tx.update(socialAutomation).set(values).where(eq(socialAutomation.id, id)).returning()
    : await tx
        .insert(socialAutomation)
        .values({ storeId, ...values })
        .returning()
  if (!row) throw new SocialAutomationError('automation_missing')
  return publicAutomation(row)
}

/** Remove one automation. Posts it already made stay (their `automation_id` is cleared). */
export async function deleteSocialAutomation(tx: StoreTx, id: string): Promise<boolean> {
  const gone = await tx
    .delete(socialAutomation)
    .where(eq(socialAutomation.id, id))
    .returning({ id: socialAutomation.id })
  return gone.length > 0
}
