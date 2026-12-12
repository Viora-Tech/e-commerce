/** SOURCE OF TRUTH: the "customer emails stopped" alert's record — WHAT: the template id the alert rows carry in `notification`, its windows, and whether the bell shows it (`emailsStoppedAlertShowing`) / WHY: the bell (`activity/feed.ts`) reads it without loading the watch's email code, whose imports reach the plugin registry and would make a load cycle */
import { notification, type StoreTx } from '@commerce/db'
import { and, eq, gte, sql } from 'drizzle-orm'

/** The template id the alert is logged under in `notification` (no order). */
export const EMAILS_STOPPED_TEMPLATE = 'emails_stopped_alert'
/** How far back the watch looks. */
export const EMAILS_STOPPED_WINDOW_MS = 6 * 60 * 60 * 1000
/** One alert per store per this long; the bell shows it for the same time. */
export const EMAILS_STOPPED_REPEAT_MS = 12 * 60 * 60 * 1000
/** The bell's line: the owners were told within the repeat window (`activity/feed.ts`). */
export async function emailsStoppedAlertShowing(tx: StoreTx, now = new Date()): Promise<boolean> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(notification)
    .where(
      and(
        eq(notification.template, EMAILS_STOPPED_TEMPLATE),
        gte(notification.createdAt, new Date(now.getTime() - EMAILS_STOPPED_REPEAT_MS)),
      ),
    )
  return (row?.n ?? 0) > 0
}
