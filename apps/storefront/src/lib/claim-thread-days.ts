/** SOURCE OF TRUTH: day groups of a warranty claim's chat — WHAT: splits the thread into days in the store's time zone and names each day (Today, Yesterday, 14 Dec, 14 Dec 2025) and each time (10:12 am) / WHY: the shopper reads the chat like a messaging app, with day separators instead of a date on every bubble */

/** The calendar day of `d` in `timeZone`, as YYYY-MM-DD (en-CA writes it that way). */
export const dayKey = (d: Date, timeZone: string): string =>
  new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone,
  }).format(d)

/** The time of day in the store's zone: "10:12 am". */
export const timeOfDay = (d: Date, timeZone: string): string =>
  new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone }).format(d)

/** Entries of one day, oldest first, with what the day separator says. */
export type ClaimDay<T> = { key: string; label: string; entries: T[] }

/**
 * Groups `entries` (already oldest first) by day. `words.today` / `words.yesterday` name the two
 * nearest days; older days read "14 Dec", and "14 Dec 2025" when not this year.
 */
export function groupByDay<T extends { at: Date }>(
  entries: readonly T[],
  timeZone: string,
  now: Date,
  words: { today: string; yesterday: string },
): ClaimDay<T>[] {
  const today = dayKey(now, timeZone)
  const yesterday = dayKey(new Date(now.getTime() - 24 * 60 * 60 * 1000), timeZone)
  const label = (d: Date, key: string) => {
    if (key === today) return words.today
    if (key === yesterday) return words.yesterday
    const sameYear = key.slice(0, 4) === today.slice(0, 4)
    return new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      ...(sameYear ? {} : { year: 'numeric' }),
      timeZone,
    }).format(d)
  }
  const days: ClaimDay<T>[] = []
  for (const e of entries) {
    if (Number.isNaN(e.at.getTime())) continue
    const key = dayKey(e.at, timeZone)
    const last = days.at(-1)
    if (last?.key === key) last.entries.push(e)
    else days.push({ key, label: label(e.at, key), entries: [e] })
  }
  return days
}
