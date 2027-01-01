import {
  DEFAULT_TIME_ZONE,
  formatInZone,
  isValidDate,
  wallClock,
  dayKey as zoneDayKey,
} from '@commerce/dates'
import { datesContent } from '@/data/dates'
import { localize } from '@/lib/copy'
import { INTL_LOCALE, type Locale } from '@/lib/i18n'
import type { Clock } from '@/lib/region'

const DAY_MS = 86_400_000
/**
 * Every formatter here is pinned to the store's zone (`DEFAULT_TIME_ZONE`, Asia/Kolkata —
 * this platform is India-only today) through `formatInZone` in `@commerce/dates`. Without an
 * explicit zone, `Intl.DateTimeFormat` falls back to the runtime's own default, which can
 * differ between the Next.js server process and the browser (e.g. a server on UTC, a browser
 * on IST) and produce a server/client text mismatch — a React hydration error.
 */

/** What a date that cannot be read shows, instead of throwing. */
export const NO_DATE = '—'

/**
 * Any `Intl` date pattern, in the member's language and the store's zone. A value that is not a
 * date ("30-11-2026", "", a courier's typo) shows `NO_DATE`: `Intl` throws "Invalid time value"
 * on it, and one such value from courier data took down the whole order page (#2503, 29 Nov).
 * Every formatter below goes through here.
 */
export function formatPattern(
  value: Date | string | number,
  options: Intl.DateTimeFormatOptions,
  locale: Locale = 'en',
): string {
  if (!isValidDate(new Date(value))) return NO_DATE
  return formatInZone(value, options, { locale: INTL_LOCALE[locale], timeZone: DEFAULT_TIME_ZONE })
}

/**
 * Hindi spells the month out ("12 सितंबर"): hi-IN's short months carry an abbreviation
 * mark ("सित॰") that reads worse than the full word.
 */
const monthStyle = (locale: Locale) => (locale === 'hi' ? 'long' : 'short')

/** `clock` is the member's time format (Account → Language & region); 12-hour unless they chose 24. */
function formats(locale: Locale, clock: Clock = '12h') {
  const month = monthStyle(locale)
  const hour12 = clock === '12h'
  const as = (options: Intl.DateTimeFormatOptions) => ({
    format: (d: Date) => formatPattern(d, options, locale),
  })
  return {
    time: as({ hour: hour12 ? 'numeric' : '2-digit', minute: '2-digit', hour12 }),
    dayMonth: as({ day: 'numeric', month }),
    dayMonthYear: as({ day: 'numeric', month, year: 'numeric' }),
    full: as({ dateStyle: 'medium', timeStyle: 'short', hour12 }),
    medium: as({ dateStyle: 'medium' }),
  }
}

/** The date shifted so its UTC getters read as IST wall-clock time. */
function toIst(d: Date): Date {
  return wallClock(d)
}

/** IST calendar day as a sortable/comparable number, independent of the runtime's own timezone. */
function istDayNumber(d: Date): number {
  const ist = toIst(d)
  return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate())
}

/** IST calendar year, independent of the runtime's own timezone. */
function istYear(d: Date): number {
  return toIst(d).getUTCFullYear()
}

/** Whole days between two dates, ignoring the time of day, in IST. */
function daysApart(value: Date, now: Date): number {
  return Math.round((istDayNumber(now) - istDayNumber(value)) / DAY_MS)
}

/**
 * "Today 4:05 pm", "Yesterday 9:12 am", then "5 Oct" (the year joins once it is not this
 * year): the Proofly stamp. Pair with `formatDateTime` as a title/tooltip for the exact moment.
 */
export function formatWhen(
  value: Date | string,
  now = new Date(),
  locale: Locale = 'en',
  clock: Clock = '12h',
): string {
  const date = new Date(value)
  const days = daysApart(date, now)
  const f = formats(locale, clock)
  const copy = localize(datesContent, locale)
  const at = f.time.format(date).toLowerCase()
  if (days === 0) return copy.todayAt(at)
  if (days === 1) return copy.yesterdayAt(at)
  const day = istYear(date) === istYear(now) ? f.dayMonth : f.dayMonthYear
  return day.format(date)
}

/** The time of day alone, "2:14 pm": rows under a day heading (`formatDay`). */
export function formatTime(
  value: Date | string,
  locale: Locale = 'en',
  clock: Clock = '12h',
): string {
  return formats(locale, clock).time.format(new Date(value)).toLowerCase()
}

/** "just now", "5 minutes ago", "3 hours ago", "2 days ago". */
export function formatAgo(value: Date | string, now = new Date(), locale: Locale = 'en'): string {
  const copy = localize(datesContent, locale)
  const minutes = Math.floor((now.getTime() - new Date(value).getTime()) / 60_000)
  if (Number.isNaN(minutes)) return NO_DATE
  if (minutes < 1) return copy.justNow
  if (minutes < 60) return copy.minutesAgo(minutes)
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return copy.hoursAgo(hours)
  return copy.daysAgoShort(Math.floor(hours / 24))
}

/** Day heading for grouped lists: "Today", "Yesterday", "3 Sept 2026". */
export function formatDay(value: Date | string, now = new Date(), locale: Locale = 'en'): string {
  const date = new Date(value)
  const days = daysApart(date, now)
  const copy = localize(datesContent, locale)
  if (days === 0) return copy.today
  if (days === 1) return copy.yesterday
  return formats(locale).dayMonthYear.format(date)
}

/** Date and time in one line, for tables and print. */
export function formatDateTime(
  value: Date | string,
  locale: Locale = 'en',
  clock: Clock = '12h',
): string {
  return formats(locale, clock).full.format(new Date(value))
}

/** Date only, no time: "12 Sept 2026". */
export function formatDate(value: Date | string, locale: Locale = 'en'): string {
  return formats(locale).medium.format(new Date(value))
}

/** The IST calendar day `YYYY-MM-DD`: groups everything placed that day, and sorts as text. */
export function dayKey(value: Date | string): string {
  return zoneDayKey(new Date(value))
}

/** Today in the store's zone as `YYYY-MM-DD`, what a date field starts on. */
export function todayKey(now: Date = new Date()): string {
  return zoneDayKey(now)
}
