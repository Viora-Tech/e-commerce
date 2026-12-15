/**
 * The Countdown block's arithmetic (pure, so the server and tests share it): the moment a
 * countdown runs to (a fixed deadline, or today's cut-off hour in the store's time zone, as
 * Zero Drift's ships-today strip does) and the time left split into days, hours, minutes and
 * seconds.
 */

export type CountdownMode = 'deadline' | 'daily'

export type TimeLeft = { days: number; hours: number; minutes: number; seconds: number }

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** The deadline as a time, or null when it is blank or not a date. */
export function deadlineAt(deadline: string): number | null {
  if (!deadline.trim()) return null
  const at = Date.parse(deadline)
  return Number.isFinite(at) ? at : null
}

/** The store's time zone. The platform keeps every store on India time today (analytics too);
 * when stores get their own zone setting, the Countdown reads it from here. */
export const STORE_TIME_ZONE = 'Asia/Kolkata'

/** How far `timeZone` is ahead of UTC at `now`, in ms (from the wall clock Intl reports). */
function zoneOffset(now: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(now)
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0)
  const wall = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  )
  return wall - Math.floor(now / 1000) * 1000
}

/**
 * Today's cut-off (`hour` o'clock in `timeZone`) as a time, or null once it has passed today:
 * after the cut-off the block shows its "after" text, like the theme.
 */
export function cutoffAt(now: number, hour: number, timeZone = STORE_TIME_ZONE): number | null {
  const offset = zoneOffset(now, timeZone)
  const local = now + offset
  const midnight = Math.floor(local / DAY) * DAY
  const cutoff = midnight + Math.min(23, Math.max(0, Math.round(hour))) * HOUR - offset
  return cutoff > now ? cutoff : null
}

/** What the editor shows when the real countdown has nothing to show (passed, or no date). */
export const SAMPLE_LEFT: TimeLeft = { days: 0, hours: 2, minutes: 14, seconds: 9 }

/** What is left until `target`; null when it has passed. */
export function timeLeft(now: number, target: number | null): TimeLeft | null {
  if (target === null || target <= now) return null
  let rest = Math.floor((target - now) / 1000)
  const days = Math.floor(rest / 86_400)
  rest -= days * 86_400
  const hours = Math.floor(rest / 3600)
  rest -= hours * 3600
  const minutes = Math.floor(rest / 60)
  return { days, hours, minutes, seconds: rest - minutes * 60 }
}

/** "2d 4h", "2h 14m", "14m 05s": the two largest parts, as the theme writes it. */
export function shortTime(left: TimeLeft, units: { d: string; h: string; m: string; s: string }) {
  const pad = (n: number) => String(n).padStart(2, '0')
  if (left.days > 0) return `${left.days}${units.d} ${left.hours}${units.h}`
  if (left.hours > 0) return `${left.hours}${units.h} ${left.minutes}${units.m}`
  return `${left.minutes}${units.m} ${pad(left.seconds)}${units.s}`
}
