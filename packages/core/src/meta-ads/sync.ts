/** SOURCE OF TRUTH: the Ads results insights sync — WHAT: reads the ad account's daily ad numbers and campaign settings from Meta and replaces our copy of those days / WHY: the pages read our database, never Meta; no transaction stays open while Meta answers */
import { dayKey } from '@commerce/dates'
import { type Db, metaAdsAccount, metaAdsCampaign, metaAdsInsight, withStore } from '@commerce/db'
import { and, eq, gte, lte, sql } from 'drizzle-orm'
import { ChannelApiError } from '../sales-channels/providers'
import { decryptSecret } from '../secrets'
import type { MetaAdsDeps } from './connect'
import { shiftDay } from './days'
import { fetchCampaigns, fetchInsights, type InsightRow, type MetaCampaignRow } from './graph'

/** The first sync reads this many days back; later ones re-read the last week (Meta revises it). */
export const FIRST_SYNC_DAYS = 90
export const RESYNC_DAYS = 7

/** How often the worker's sweep syncs every connected ad account. */
export const META_ADS_SYNC_EVERY_MS = 24 * 60 * 60_000

const BATCH = 500

export type MetaAdsSyncResult =
  | { state: 'skipped' }
  | { state: 'synced'; rows: number; campaigns: number; since: string; until: string }
  | { state: 'error' | 'expired'; message: string }

/** `excluded.<column>` in an upsert: the value the insert tried to write. */
const excluded = (column: string) => sql.raw(`excluded.${column}`)

/** Replaces our copy of `since`..`until` with what Meta said, and the campaigns' settings. */
async function saveCopy(
  db: Db,
  storeId: string,
  range: { since: string; until: string },
  rows: InsightRow[],
  campaigns: MetaCampaignRow[],
  now: Date,
) {
  await withStore(db, storeId, async (tx) => {
    await tx
      .delete(metaAdsInsight)
      .where(
        and(
          eq(metaAdsInsight.storeId, storeId),
          gte(metaAdsInsight.day, range.since),
          lte(metaAdsInsight.day, range.until),
        ),
      )
    for (let i = 0; i < rows.length; i += BATCH) {
      await tx
        .insert(metaAdsInsight)
        .values(rows.slice(i, i + BATCH).map((r) => ({ ...r, storeId, syncedAt: now })))
        .onConflictDoNothing()
    }
    if (campaigns.length > 0) {
      await tx
        .insert(metaAdsCampaign)
        .values(campaigns.map((c) => ({ ...c, storeId, syncedAt: now })))
        .onConflictDoUpdate({
          target: [metaAdsCampaign.storeId, metaAdsCampaign.campaignId],
          set: {
            name: excluded('name'),
            status: excluded('status'),
            dailyBudgetMinor: excluded('daily_budget_minor'),
            objective: excluded('objective'),
            startedAt: excluded('started_at'),
            syncedAt: now,
          },
        })
    }
    await tx
      .update(metaAdsAccount)
      .set({ status: 'connected', lastSyncAt: now, lastSyncError: null, updatedAt: now })
      .where(eq(metaAdsAccount.storeId, storeId))
  })
}

/**
 * One store's sync (the daily sweep, and "Sync now"): the last 7 days again, or 90 days the
 * first time. Meta's day buckets are the ad account's own days (India time for Indian shops).
 * A refused token marks the account expired (reconnect); other refusals keep Meta's words.
 */
export async function syncMetaAds(
  db: Db,
  storeId: string,
  deps: MetaAdsDeps,
  now = new Date(),
): Promise<MetaAdsSyncResult> {
  const account = await withStore(db, storeId, (tx) =>
    tx
      .select()
      .from(metaAdsAccount)
      .where(eq(metaAdsAccount.storeId, storeId))
      .then((r) => r[0]),
  )
  if (!account?.adAccountId || !deps.app) return { state: 'skipped' }
  if (account.status !== 'connected' && account.status !== 'error') return { state: 'skipped' }
  const fail = async (state: 'error' | 'expired', message: string): Promise<MetaAdsSyncResult> => {
    await withStore(db, storeId, (tx) =>
      tx
        .update(metaAdsAccount)
        .set({ status: state, lastSyncError: message.slice(0, 300), updatedAt: now })
        .where(eq(metaAdsAccount.storeId, storeId)),
    )
    return { state, message }
  }
  if (account.expiresAt && account.expiresAt <= now)
    return fail('expired', 'Facebook access ran out. Connect again.')

  const until = dayKey(now, account.timezone ?? undefined)
  const since = shiftDay(until, -((account.lastSyncAt ? RESYNC_DAYS : FIRST_SYNC_DAYS) - 1))
  const range = { since, until }
  try {
    const token = decryptSecret(account.accessToken, deps.secret)
    const [rows, campaigns] = await Promise.all([
      fetchInsights(deps.fetch, deps.app, token, account.adAccountId, range),
      fetchCampaigns(deps.fetch, deps.app, token, account.adAccountId),
    ])
    await saveCopy(db, storeId, range, rows, campaigns, now)
    return { state: 'synced', rows: rows.length, campaigns: campaigns.length, since, until }
  } catch (error) {
    if (error instanceof ChannelApiError)
      return fail(error.kind === 'auth' ? 'expired' : 'error', error.message)
    throw error
  }
}
