import type { RecapStory } from '@commerce/core/recap'
import type { RecapContent } from '@/data/recap'

/*
 * The stats a shopper can put on their share card (Figma "8 · Calm data style", 06 Share): only
 * the ones their story has, never money. Used by the share sheet (to offer them) and the card
 * route (to draw the chosen ones), so both agree.
 */

export const SHARE_STAT_KEYS = ['rank', 'brand', 'hour', 'orders', 'items', 'month'] as const
export type ShareStatKey = (typeof SHARE_STAT_KEYS)[number]
export type ShareStat = { key: ShareStatKey; value: string; label: string }

/** How many stats fit on a card. */
export const SHARE_STAT_MAX = 3

/** Every stat this story can show, in the order the picker lists them. */
export function shareStatOptions(story: RecapStory, copy: RecapContent): ShareStat[] {
  const out: ShareStat[] = []
  const l = copy.card.labels
  const rank = story.slides.find((s) => s.id === 'rank')
  if (rank?.id === 'rank')
    out.push({ key: 'rank', value: copy.card.top(rank.topPercent), label: l.rank })
  if (story.badges.brand) out.push({ key: 'brand', value: story.badges.brand, label: l.brand })
  const hour = story.slides.find((s) => s.id === 'hour')
  if (hour?.id === 'hour') {
    const time = `${copy.hour.hourNumber(hour.hour)} ${copy.hour.amPm(hour.hour)}`
    out.push({ key: 'hour', value: time, label: l.hour })
  }
  out.push({
    key: 'orders',
    value: String(story.orders),
    label: copy.orders.ordersLabel(story.orders),
  })
  out.push({ key: 'items', value: String(story.items), label: copy.orders.itemsLabel(story.items) })
  const orders = story.slides.find((s) => s.id === 'orders')
  if (orders?.id === 'orders' && orders.busiestMonth !== null) {
    out.push({ key: 'month', value: copy.orders.monthShort(orders.busiestMonth), label: l.month })
  }
  return out
}

/** The chosen stats (from `?stats=rank,brand`), kept to the ones the story has; the first three by default. */
export function pickShareStats(options: ShareStat[], wanted: string | null): ShareStat[] {
  const keys = (wanted ?? '').split(',').filter(Boolean)
  const chosen = options.filter((o) => keys.includes(o.key)).slice(0, SHARE_STAT_MAX)
  return chosen.length ? chosen : options.slice(0, SHARE_STAT_MAX)
}

/**
 * The days of the year the card's ring marks: the intro slide's order days, or for a one-order
 * story the day of its one order (`orderedOn`, a store-time date).
 */
export function cardOrderDays(story: RecapStory): { orderDays: number[]; daysInYear: number } {
  const daysInYear = (Date.UTC(story.year + 1, 0, 1) - Date.UTC(story.year, 0, 1)) / 86_400_000
  const intro = story.slides.find((s) => s.id === 'intro')
  if (intro?.id === 'intro') return { orderDays: intro.orderDays, daysInYear: intro.daysInYear }
  const pick = story.slides.find((s) => s.id === 'pick')
  if (pick?.id !== 'pick') return { orderDays: [], daysInYear }
  const [y, m, d] = pick.orderedOn.split('-').map(Number)
  const day = Math.round(
    (Date.UTC(y ?? story.year, (m ?? 1) - 1, d ?? 1) - Date.UTC(story.year, 0, 1)) / 86_400_000,
  )
  return { orderDays: day >= 0 && day < daysInYear ? [day] : [], daysInYear }
}
