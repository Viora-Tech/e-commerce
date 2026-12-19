import { daysAgo, shortDate } from './format'

/** A run of orders under one eyebrow: today, yesterday, or a date ("14 Dec"). */
export type OrderGroup<T> = { key: string; label: string; today: boolean; items: T[] }

type Labels = { today: string; yesterday: string }

/** Splits a newest-first list into day groups (Figma P2 "TODAY" / "YESTERDAY"). */
export function groupByDay<T extends { placedAt: Date | string }>(
  orders: T[],
  labels: Labels,
  now: Date = new Date(),
): OrderGroup<T>[] {
  const groups: OrderGroup<T>[] = []
  for (const o of orders) {
    const age = daysAgo(o.placedAt, now)
    const label =
      age === 0 ? labels.today : age === 1 ? labels.yesterday : shortDate(o.placedAt).toUpperCase()
    const last = groups[groups.length - 1]
    if (last && last.label === label) last.items.push(o)
    else groups.push({ key: `${label}-${groups.length}`, label, today: age === 0, items: [o] })
  }
  return groups
}
