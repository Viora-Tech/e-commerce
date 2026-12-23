/** SOURCE OF TRUTH: Ads results calendar days — WHAT: `YYYY-MM-DD` arithmetic and the days of a range / WHY: Meta and our report both bucket by the shop's day (India time); plain string days never shift with the server's zone */

const DAY_MS = 86_400_000

/** `day` moved by `n` days (`2026-12-01`, -1 → `2026-11-30`). */
export function shiftDay(day: string, n: number): string {
  return new Date(new Date(`${day}T00:00:00.000Z`).getTime() + n * DAY_MS)
    .toISOString()
    .slice(0, 10)
}

/** How many days `from`..`to` covers, both included. */
export function daysIn(from: string, to: string): number {
  const span =
    new Date(`${to}T00:00:00.000Z`).getTime() - new Date(`${from}T00:00:00.000Z`).getTime()
  return Math.max(1, Math.round(span / DAY_MS) + 1)
}

/** Every day from `from` to `to`, both included. */
export function eachDay(from: string, to: string): string[] {
  const n = daysIn(from, to)
  return Array.from({ length: n }, (_, i) => shiftDay(from, i))
}

/** The same number of days just before `from`..`to`: "Compare: previous period". */
export function previousRange(range: { from: string; to: string }): { from: string; to: string } {
  const n = daysIn(range.from, range.to)
  return { from: shiftDay(range.from, -n), to: shiftDay(range.from, -1) }
}
