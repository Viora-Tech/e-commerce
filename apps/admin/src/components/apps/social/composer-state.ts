/** The Social posting composer's draft, its checks and the "best time" pick (pure, no React). */
import type { PickedMedia } from '@/components/media/media-pick-dialog'
import { addDays } from './calendar-dates'
import type { CaptionTone, SocialAccount, SocialNetwork, SocialSettingsData } from './social-types'

export type PickedProduct = {
  id: string
  title: string
  imageUrl: string | null
  /** The first variant's price, in paise (shown beside the title). */
  pricePaise?: number | null
  /** The product's pictures, for picking which ones go out. */
  images?: { id: string; url: string }[]
  /** The product's tags, offered as hashtag ideas. */
  tags?: string[]
}

export type ComposerDraft = {
  source: 'product' | 'upload'
  product: PickedProduct | null
  /** How many of the product's pictures (more than one: a carousel). */
  pictures: number
  /** The product's pictures that go out, in the order they were picked; empty: the first one. */
  productMedia: { id: string; url: string }[]
  media: PickedMedia[]
  accountIds: string[]
  caption: string
  /** As typed: "#gaming #mousepad". */
  hashtags: string
  /** A different caption for one network; empty means the main caption. */
  captions: Partial<Record<SocialNetwork, string>>
  when: 'now' | 'later' | 'best'
  /** For `later`: `YYYY-MM-DDTHH:MM` in local time (the input's own format). */
  at: string
  approveFirst: boolean
  tone: CaptionTone
}

export type NetworkInfo = SocialSettingsData['networks'][number]

/** `YYYY-MM-DDTHH:MM` for a datetime-local input. */
export function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

export function emptyDraft(opts: {
  at: Date | null
  approveFirst: boolean
  tone: CaptionTone
  bestTime: boolean
}): ComposerDraft {
  return {
    source: 'product',
    product: null,
    pictures: 1,
    productMedia: [],
    media: [],
    accountIds: [],
    caption: '',
    hashtags: '',
    captions: {},
    when: opts.at ? 'later' : opts.bestTime ? 'best' : 'now',
    at: toLocalInput(opts.at ?? new Date(Date.now() + 60 * 60_000)),
    approveFirst: opts.approveFirst,
    tone: opts.tone,
  }
}

const hasVideo = (d: ComposerDraft) =>
  d.source === 'upload' && d.media.some((m) => m.contentType?.startsWith('video/'))

/** Why an account cannot take this post, or null. */
export function accountBlock(
  account: SocialAccount,
  draft: ComposerDraft,
  networks: readonly NetworkInfo[],
): 'notReady' | 'youtubeNeedsVideo' | null {
  const info = networks.find((n) => n.network === account.network)
  if (account.status !== 'connected' || !info?.publishes) return 'notReady'
  if (info.media.videoRequired && !hasVideo(draft)) return 'youtubeNeedsVideo'
  return null
}

/** The networks the chosen accounts are on, in display order. */
export function chosenNetworks(draft: ComposerDraft, accounts: readonly SocialAccount[]) {
  const set = new Set(accounts.filter((a) => draft.accountIds.includes(a.id)).map((a) => a.network))
  return (['instagram', 'facebook', 'x', 'youtube'] as const).filter((n) => set.has(n))
}

/** The next start of a best-time slot (local clock) at least 15 minutes ahead, within a week. */
export function nextBestTime(info: NetworkInfo | undefined, now = new Date()): Date {
  const soon = new Date(now.getTime() + 15 * 60_000)
  for (let ahead = 0; ahead < 8; ahead++) {
    const day = addDays(now, ahead)
    const weekend = day.getDay() === 0 || day.getDay() === 6
    const slots = info ? (weekend ? info.bestTimes.weekend : info.bestTimes.weekday) : []
    for (const s of slots) {
      const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, s.from)
      if (at >= soon) return at
    }
  }
  return new Date(now.getTime() + 60 * 60_000)
}

/** When the post goes out: now (undefined), the picked time, or the best time. */
export function scheduledAt(draft: ComposerDraft, best: Date): Date | undefined {
  if (draft.when === 'now') return undefined
  if (draft.when === 'best') return best
  const at = new Date(draft.at)
  return Number.isNaN(at.getTime()) ? undefined : at
}

/** The first thing missing before the post can be saved, as a copy key; null when ready. */
export function missing(
  draft: ComposerDraft,
  editing: boolean,
): 'needContent' | 'needAccount' | 'needCaption' | null {
  if (!editing) {
    if (draft.source === 'product' ? !draft.product : draft.media.length === 0) {
      return 'needContent'
    }
    if (draft.accountIds.length === 0) return 'needAccount'
  }
  if (!draft.caption.trim()) return 'needCaption'
  return null
}
