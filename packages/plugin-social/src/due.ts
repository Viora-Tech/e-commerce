/** SOURCE OF TRUTH: Social posting's due sweep, per store — WHAT: claim targets whose time has come (and ones stuck mid-publish) and hand back their ids for `publish` jobs; fail posts held too long for a lost account / WHY: the claim is one UPDATE … RETURNING with SKIP LOCKED, so two workers never publish the same target */
import type { StoreTx } from '@commerce/db'
import { sql } from 'drizzle-orm'
import { failLongHeldTargets } from './accounts'

/** Targets claimed per store per sweep; the next minute takes the rest. */
const CLAIM_BATCH = 20
/** A target `publishing` this long had its job lost (worker restart): it is claimed again. */
const STUCK_AFTER_MS = 15 * 60_000

/**
 * Claim due targets in this store's transaction: `scheduled` ones whose `due_at` passed, and
 * `publishing` ones untouched for 15 minutes. Returns the claimed ids, oldest first.
 */
export async function claimDueTargets(
  tx: StoreTx,
  now = new Date(),
  limit = CLAIM_BATCH,
): Promise<string[]> {
  await failLongHeldTargets(tx, now)
  const stuck = new Date(now.getTime() - STUCK_AFTER_MS)
  const rows = await tx.execute<{ id: string }>(sql`
    update social_post_target t set status = 'publishing', updated_at = ${now.toISOString()}
    where t.id in (
      select id from social_post_target
      where (status = 'scheduled' and due_at is not null and due_at <= ${now.toISOString()})
         or (status = 'publishing' and updated_at < ${stuck.toISOString()})
      order by due_at nulls last
      limit ${limit}
      for update skip locked
    )
    returning t.id`)
  const ids = rows.map((r) => r.id)
  if (ids.length) {
    await tx.execute(sql`
      update social_post set status = 'publishing', updated_at = ${now.toISOString()}
      where status = 'scheduled' and id in (
        select post_id from social_post_target where id in (${sql.join(
          ids.map((id) => sql`${id}::uuid`),
          sql`, `,
        )}))`)
  }
  return ids
}

/** The queue dedupe key of one target's publish job. */
export const publishDedupeKey = (targetId: string) => `target:${targetId}`
