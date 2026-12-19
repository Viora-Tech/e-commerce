const sum = (series: number[], hours: number) => series.slice(0, hours).reduce((a, b) => a + b, 0)

/**
 * "+18%": today's sales against the same weekday last week, over the hours of the day that are
 * complete, so a morning is never held up against a whole day. Null when no hour is complete yet
 * or last week had no sales by now.
 */
export function changeByHour(today: number[], lastWeek: number[], hour: number): string | null {
  const before = sum(lastWeek, hour)
  if (before <= 0) return null
  const pct = Math.round(((sum(today, hour) - before) / before) * 100)
  return `${pct >= 0 ? '+' : ''}${pct}%`
}
