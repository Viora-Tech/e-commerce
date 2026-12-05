/**
 * The calendar periods the store AI's tools answer for (audit #103): "this month",
 * "last week", a custom date range, or the rolling last N days. Before, the tools only took N
 * days, so "this month" quietly became the last 30 days. Pure: the store's time zone decides
 * where days, weeks (Monday first) and months start.
 *
 * Every period comes with a like-for-like window to compare with (Ask AI audit, 5 Dec): a period
 * still running ("this week" on a Saturday) is compared with the SAME days of the one before,
 * up to the same time, never with a whole week; a finished month with the whole month before.
 * `prevLabel` says which, so the answer can name it.
 */
import { dayKey, dayStart, formatInZone, startOfDay, startOfMonth } from '@commerce/dates'
import { z } from 'zod'

const DAY_MS = 86_400_000

const AI_PERIODS = [
  'days',
  'today',
  'yesterday',
  'this_week',
  'last_week',
  'this_month',
  'last_month',
  'this_year',
  'custom',
] as const
type AiPeriod = (typeof AI_PERIODS)[number]

/**
 * The tools' shared input: a named period, or N days, or a custom from–to (both days count).
 * `defaultPeriod` is what the tool reads when the merchant names none: rates use the last full
 * month, since a few days of a new month say little.
 */
export const periodInput = (defaultDays: number, defaultPeriod: AiPeriod = 'days') => ({
  period: z
    .enum(AI_PERIODS)
    .default(defaultPeriod)
    .describe(
      'Which period: "days" = the last N days including today; today, yesterday, this_week, last_week, this_month, last_month, this_year (calendar, store time zone); "custom" = from–to.',
    ),
  days: z.number().int().min(1).max(366).default(defaultDays),
  from: z.iso.date().optional().describe('Custom period: first day, YYYY-MM-DD.'),
  to: z.iso.date().optional().describe('Custom period: last day, YYYY-MM-DD (included).'),
})

type PeriodInput = {
  period: AiPeriod
  days: number
  from?: string | undefined
  to?: string | undefined
}

export type ResolvedPeriod = {
  from: Date
  to: Date
  /** The window to compare with: like for like (see the file comment). */
  prevFrom: Date
  prevTo: Date
  /** How the answer names it: "this month (1–5 Dec)". */
  label: string
  /** How the answer names the window before: "the same days last month (1–5 Nov)". */
  prevLabel: string
  /** The period has not ended yet (today, this week, this month, this year). */
  running: boolean
}

/** "5 Dec", "1–30 Nov", "28 Nov – 5 Dec"; the year only when it is not the current one. */
export function spanText(from: Date, to: Date, timeZone: string, now: Date = to): string {
  const last = new Date(Math.max(to.getTime() - 1, from.getTime()))
  const a = dayKey(from, timeZone)
  const b = dayKey(last, timeZone)
  const thisYear = dayKey(now, timeZone).slice(0, 4)
  const withYear = a.slice(0, 4) !== thisYear || b.slice(0, 4) !== thisYear
  const fmt = (d: Date) =>
    formatInZone(
      d,
      withYear
        ? { day: 'numeric', month: 'short', year: 'numeric' }
        : { day: 'numeric', month: 'short' },
      { timeZone },
    )
  if (a === b) return fmt(from)
  if (a.slice(0, 7) === b.slice(0, 7)) return `${Number(a.slice(8, 10))}–${fmt(last)}`
  return `${fmt(from)} – ${fmt(last)}`
}

/** Moves a running period's elapsed time onto an earlier start, never past `cap`. */
const sameStretch = (start: Date, elapsed: number, cap: Date): Date =>
  new Date(Math.min(start.getTime() + elapsed, cap.getTime()))

/** The window for `input` at `now` in `timeZone`; a period still running ends at `now`. */
export function resolvePeriod(input: PeriodInput, now: Date, timeZone: string): ResolvedPeriod {
  const today = startOfDay(now, timeZone)
  const weekday = (new Date(today.getTime() + DAY_MS / 2).getUTCDay() + 6) % 7
  const elapsed = (from: Date) => Math.max(now.getTime() - from.getTime(), 0)
  let from: Date
  let to: Date = now
  let prevFrom: Date
  let prevTo: Date
  let name: string
  let prevName: string
  let running = false
  switch (input.period) {
    case 'today':
      from = today
      prevFrom = startOfDay(now, timeZone, -1)
      prevTo = sameStretch(prevFrom, elapsed(from), from)
      name = 'today'
      prevName = 'yesterday up to the same time'
      running = true
      break
    case 'yesterday':
      from = startOfDay(now, timeZone, -1)
      to = today
      prevFrom = startOfDay(now, timeZone, -2)
      prevTo = from
      name = 'yesterday'
      prevName = 'the day before'
      break
    case 'this_week':
      from = startOfDay(now, timeZone, -weekday)
      prevFrom = startOfDay(now, timeZone, -weekday - 7)
      prevTo = sameStretch(prevFrom, elapsed(from), from)
      name = 'this week so far'
      prevName = 'the same days last week'
      running = true
      break
    case 'last_week':
      from = startOfDay(now, timeZone, -weekday - 7)
      to = startOfDay(now, timeZone, -weekday)
      prevFrom = startOfDay(now, timeZone, -weekday - 14)
      prevTo = from
      name = 'last week'
      prevName = 'the week before'
      break
    case 'this_month':
      from = startOfMonth(now, timeZone)
      prevFrom = startOfMonth(now, timeZone, -1)
      prevTo = sameStretch(prevFrom, elapsed(from), from)
      name = 'this month so far'
      prevName = 'the same days last month'
      running = true
      break
    case 'last_month':
      from = startOfMonth(now, timeZone, -1)
      to = startOfMonth(now, timeZone)
      prevFrom = startOfMonth(now, timeZone, -2)
      prevTo = from
      name = 'last month'
      prevName = 'the month before'
      break
    case 'this_year': {
      const month = Number(dayKey(now, timeZone).slice(5, 7))
      from = startOfMonth(now, timeZone, -(month - 1))
      prevFrom = startOfMonth(now, timeZone, -(month - 1) - 12)
      prevTo = sameStretch(prevFrom, elapsed(from), from)
      name = 'this year so far'
      prevName = 'the same days last year'
      running = true
      break
    }
    default: {
      if (input.period === 'custom' && input.from && input.to && input.from <= input.to) {
        from = dayStart(input.from, timeZone)
        to = new Date(Math.min(dayStart(input.to, timeZone).getTime() + DAY_MS, now.getTime()))
        name = 'the chosen dates'
      } else {
        from = startOfDay(now, timeZone, -(input.days - 1))
        name = input.days === 1 ? 'today' : `the last ${input.days} days`
        running = true
      }
      const length = Math.max(to.getTime() - from.getTime(), 0)
      prevFrom = new Date(from.getTime() - length)
      prevTo = from
      const days = Math.max(Math.round(length / DAY_MS), 1)
      prevName = days === 1 ? 'the day before' : `the ${days} days before`
    }
  }
  return {
    from,
    to,
    prevFrom,
    prevTo,
    label: `${name} (${spanText(from, to, timeZone, now)})`,
    prevLabel: `${prevName} (${spanText(prevFrom, prevTo, timeZone, now)})`,
    running,
  }
}
