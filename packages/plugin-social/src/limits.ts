/** SOURCE OF TRUTH: Social posting limits — WHAT: Instagram's 100 posts per 24 hours, Meta's rate-limit back-off, and caption clamping per network / WHY: pure rules the publish job and its tests share */
import { connectorFor, SOCIAL_CONNECTORS } from './connectors'
import type { SocialNetwork } from './schema'

/** Instagram's content publishing limit per account, per rolling 24 hours. */
export const IG_DAILY_LIMIT = 100
/** From this many of our own publishes, also ask Meta (`content_publishing_limit`). */
export const IG_LIMIT_CHECK_FROM = 95
const DAY_MS = 24 * 60 * 60_000
/** A post moved past the limit waits this long after the oldest one leaves the window. */
const LIMIT_MARGIN_MS = 60_000

export type DailyLimitDecision = { ok: true } | { ok: false; retryAt: Date }

/**
 * May this Instagram account publish now? `publishedAt` are its publishes we recorded (any
 * order); `metaUsage` is Meta's own `quota_usage` when we asked. At the limit the post moves to
 * just after enough publishes of the window have dropped out to make room for one more.
 */
export function dailyLimitDecision(
  publishedAt: readonly Date[],
  now: Date,
  metaUsage?: number | null,
): DailyLimitDecision {
  const since = now.getTime() - DAY_MS
  const inWindow = publishedAt
    .map((d) => d.getTime())
    .filter((t) => t > since)
    .sort((a, b) => a - b)
  const used = Math.max(inWindow.length, metaUsage ?? 0)
  if (used < IG_DAILY_LIMIT) return { ok: true }
  // The publish whose leaving frees a slot. Meta may count posts made in the Instagram app
  // that we never saw: then our oldest is the best guess, or an hour when we have none.
  const freeing = inWindow[Math.max(0, inWindow.length - IG_DAILY_LIMIT)]
  const retryAt =
    freeing !== undefined ? freeing + DAY_MS + LIMIT_MARGIN_MS : now.getTime() + 3_600_000
  return { ok: false, retryAt: new Date(Math.max(retryAt, now.getTime() + LIMIT_MARGIN_MS)) }
}

/** Whether our own count is close enough to the limit to ask Meta as well. */
export const shouldAskMetaQuota = (publishedInWindow: number) =>
  publishedInWindow >= IG_LIMIT_CHECK_FROM

/** Above this share of Meta's rate limit (percent), an account's posts wait. */
export const USAGE_SLOW_DOWN_AT = 80
export const SLOW_DOWN_MS = 10 * 60_000

/** When an account's next post may go, given Meta's reported usage; null: no wait. */
export function slowDownUntil(usagePercent: number, now: Date): Date | null {
  return usagePercent > USAGE_SLOW_DOWN_AT ? new Date(now.getTime() + SLOW_DOWN_MS) : null
}

export const CAPTION_LIMITS = Object.fromEntries(
  Object.values(SOCIAL_CONNECTORS).map((c) => [c.network, c.caption]),
) as Record<SocialNetwork, { chars: number; hashtags: number }>

/** Instagram links are not clickable, so its caption ends with this instead of the URL. */
export const INSTAGRAM_LINK_LINE = 'Shop now: link in bio'

const asTag = (h: string) => `#${h.replace(/^#+/, '').replace(/\s+/g, '')}`

/**
 * The caption sent to one network: the text, the link (clickable networks) or the "link in
 * bio" line (Instagram), then the hashtags, with hashtags and length clamped to the network's limits.
 */
export function composeCaption(input: {
  network: SocialNetwork
  caption: string
  hashtags: readonly string[]
  linkUrl?: string | null | undefined
}): string {
  const limit = CAPTION_LIMITS[input.network]
  const tags = [...new Set(input.hashtags.map(asTag).filter((t) => t.length > 1))].slice(
    0,
    limit.hashtags,
  )
  const ending = connectorFor(input.network).clickableLinks
    ? (input.linkUrl ?? '')
    : INSTAGRAM_LINK_LINE
  const tail = [ending, tags.join(' ')].filter(Boolean).join('\n\n')
  const room = limit.chars - (tail ? tail.length + 2 : 0)
  const text = input.caption.trim()
  const body = text.length > room ? `${text.slice(0, Math.max(0, room - 1)).trimEnd()}…` : text
  return [body, tail].filter(Boolean).join('\n\n').slice(0, limit.chars)
}
