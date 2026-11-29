import type { ChipTone } from '@/components/status/tone'
import type { api } from '@/lib/api-client'

/** Shared types and small rules for the Social posting app's admin pages. */
export type SocialPost = Awaited<ReturnType<typeof api.social.posts>>[number]
export type SocialTarget = SocialPost['targets'][number]
export type SocialAccount = Awaited<ReturnType<typeof api.social.accounts>>[number]
export type SocialAutomation = Awaited<ReturnType<typeof api.social.automations>>[number]
export type SocialSettingsData = Awaited<ReturnType<typeof api.social.settings>>
export type SocialNetwork = SocialAccount['network']
export type PostStatus = SocialPost['status']
export type TargetStatus = SocialTarget['status']
export type CaptionTone = 'friendly' | 'playful' | 'premium' | 'informative'

/** Display order everywhere: the two Meta networks first. */
export const SOCIAL_NETWORK_ORDER: SocialNetwork[] = ['instagram', 'facebook', 'x', 'youtube']

/** Networks whose posting works today (X free: the merchant taps Post on X; YouTube later). */
export const PUBLISHING_NETWORKS: SocialNetwork[] = ['instagram', 'facebook', 'x']

export const CAPTION_TONES: CaptionTone[] = ['friendly', 'playful', 'premium', 'informative']

export const POST_TONE: Record<PostStatus, ChipTone> = {
  draft: 'neutral',
  needs_approval: 'attention',
  scheduled: 'info',
  publishing: 'violet',
  published: 'success',
  partly_failed: 'danger',
  failed: 'danger',
  cancelled: 'neutral',
}

export const TARGET_TONE: Record<TargetStatus, ChipTone> = {
  scheduled: 'info',
  publishing: 'violet',
  ready_manual: 'attention',
  published: 'success',
  failed: 'danger',
  skipped: 'neutral',
  cancelled: 'neutral',
}

/** Calendar chip colours (Predis's legend): left rule plus a soft fill, light and dark. */
export const CALENDAR_TONE: Record<PostStatus, string> = {
  draft: 'border-l-muted-foreground bg-muted',
  needs_approval: 'border-l-warning bg-warning-soft',
  scheduled: 'border-l-info bg-info-soft',
  publishing: 'border-l-info bg-info-soft',
  published: 'border-l-success bg-success-soft',
  partly_failed: 'border-l-danger bg-danger-soft',
  failed: 'border-l-danger bg-danger-soft',
  cancelled: 'border-l-muted-foreground bg-muted',
}

/** "#gaming #mousepad" from what the merchant typed ("gaming, #mousepad"). */
export function parseHashtags(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,]+/)
        .map((t) => t.replace(/^#+/, '').trim())
        .filter(Boolean),
    ),
  ]
    .slice(0, 30)
    .map((t) => `#${t}`)
}

export const hashtagText = (tags: readonly string[]) => tags.join(' ')

/** The post's time as a Date, or null. */
export const postTime = (p: { scheduledAt: Date | string | null }) =>
  p.scheduledAt ? new Date(p.scheduledAt) : null

/**
 * The composer cards' header: the title sits right above the first field (no button-height
 * header row), so every card has the same small title gap. Pair with `bodyClassName="gap-4"`.
 */
export const COMPOSER_CARD = '[&>div:first-child]:min-h-0'
