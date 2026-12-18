/** SOURCE OF TRUTH: Google feed refresh — WHAT: which unchanged items are due to be sent again / WHY: Google Merchant Center drops a product not re-sent within 30 days */
/**
 * Google expires a product input that has not been inserted again for 30 days, even when
 * nothing about it changed. The catalog sync sends only changed items, so it also re-sends
 * unchanged items whose last successful send (`channel_listing.synced_at`) is older than
 * {@link REFRESH_AFTER_MS}. Oldest first, at most {@link REFRESH_MAX_PER_SYNC} per sync, so a
 * large catalog spreads over a few of the 6-hourly syncs instead of one burst.
 */

/** Re-send an unchanged item once its last send is this old (well inside Google's 30 days). */
export const REFRESH_AFTER_MS = 20 * 24 * 60 * 60_000

/** At most this many unchanged items are re-sent per sync (4 syncs a day → 1,000 a day). */
export const REFRESH_MAX_PER_SYNC = 250

export type ListedItem = { itemId: string; syncedAt: Date }

/**
 * The item ids to send again although unchanged: still in the catalog (`current`), not
 * already being sent (`sending`), last sent before the cut-off. Oldest first, capped.
 */
export function itemsDueForRefresh(
  listed: readonly ListedItem[],
  current: ReadonlySet<string>,
  sending: ReadonlySet<string>,
  now: Date,
  max: number = REFRESH_MAX_PER_SYNC,
): string[] {
  const cutoff = now.getTime() - REFRESH_AFTER_MS
  return listed
    .filter(
      (l) => current.has(l.itemId) && !sending.has(l.itemId) && l.syncedAt.getTime() <= cutoff,
    )
    .sort((a, b) => a.syncedAt.getTime() - b.syncedAt.getTime())
    .slice(0, Math.max(0, max))
    .map((l) => l.itemId)
}
