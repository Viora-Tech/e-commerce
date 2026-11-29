/** Pure date helpers for the Social posting calendar (the admin's own time zone; stores are IST). */

const DAY_MS = 24 * 60 * 60_000

export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())

export const addDays = (d: Date, n: number) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)

/** Sunday of the week `d` is in. */
export const startOfWeek = (d: Date) => addDays(startOfDay(d), -d.getDay())

/** "2026-11-29" in local time, to group posts by day. */
export const localKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** The six weeks (42 days) a month grid shows, Sunday first. */
export function monthGrid(anchor: Date): Date[] {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1)
  const start = startOfWeek(first)
  return Array.from({ length: 42 }, (_, i) => addDays(start, i))
}

export const weekDays = (anchor: Date) =>
  Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(anchor), i))

/** The range a view reads: [from, to). */
export function viewRange(view: 'month' | 'week', anchor: Date): { from: Date; to: Date } {
  const days = view === 'month' ? monthGrid(anchor) : weekDays(anchor)
  const from = days[0] ?? startOfDay(anchor)
  return { from, to: new Date(from.getTime() + days.length * DAY_MS + 2 * 60 * 60_000) }
}

/** The anchor one step back or forward. */
export function shift(view: 'month' | 'week', anchor: Date, step: -1 | 1): Date {
  return view === 'month'
    ? new Date(anchor.getFullYear(), anchor.getMonth() + step, 1)
    : addDays(anchor, 7 * step)
}

/** "11:00" from minutes after midnight. */
export const clock = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`

/** A new post's time on a day the merchant clicked: 11:00, or an hour from now when today. */
export function planTime(day: Date, now = new Date()): Date {
  const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 11, 0)
  if (at > now) return at
  const soon = new Date(now.getTime() + 60 * 60_000)
  soon.setMinutes(0, 0, 0)
  return soon
}
