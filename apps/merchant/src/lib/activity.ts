import type { ApiClient } from '@commerce/api/client'
import { daysAgo } from './format'

export type ActivityFeed = Awaited<ReturnType<ApiClient['activity']['feed']>>
export type ActivityEvent = ActivityFeed['events'][number]
export type AttentionKey = keyof ActivityFeed['attention']

/** Most pressing first: money owed, then people waiting, then stock and files. */
const ATTENTION_ORDER: AttentionKey[] = [
  'refundsFailed',
  'refundsNeeded',
  'emailsStopped',
  'returnsRequested',
  'inboxUnread',
  'outOfStock',
  'lowStock',
  'mediaFailed',
]

/** The counts that need someone, without the zeros. */
export function attentionItems(
  attention: ActivityFeed['attention'],
): { key: AttentionKey; n: number }[] {
  return ATTENTION_ORDER.map((key) => ({ key, n: attention[key] })).filter((a) => a.n > 0)
}

export type EventDay = { key: 'today' | 'yesterday' | 'earlier'; events: ActivityEvent[] }

const DAY_KEYS = ['today', 'yesterday', 'earlier'] as const

/** What happened, by day and newest first; days with nothing are left out. */
export function eventDays(events: ActivityEvent[], now: Date = new Date()): EventDay[] {
  return DAY_KEYS.map((key, days) => ({
    key,
    events: events.filter((e) => daysAgo(e.at, now) === days),
  })).filter((d) => d.events.length > 0)
}
