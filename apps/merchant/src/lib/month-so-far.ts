import { dayKey, startOfDay, startOfMonth } from '@commerce/dates'
import { changePercent } from './analytics-range'

type Days = { from: string; to: string }

export type MonthSpans = {
  /** 0 to 11, for the month's name. */
  month: number
  previousMonth: number
  /** This month's finished days; null on the 1st. */
  done: Days | null
  /** The same finished days last month, or all of a shorter month; null on the 1st. */
  before: Days | null
  /** Today's date last month, read by the hour; null when that month was shorter. */
  sameDay: string | null
}

const DAY_MS = 86_400_000

/** Which days to ask for, so a running day is never held up against a whole one. */
export function monthSpans(now: Date): MonthSpans {
  const first = startOfMonth(now)
  const previous = startOfMonth(now, undefined, -1)
  const today = dayKey(now)
  const day = Number(today.slice(8))
  const length = Math.round((first.getTime() - previous.getTime()) / DAY_MS)
  const last = (n: number) => dayKey(startOfDay(previous, undefined, n - 1))
  const month = Number(today.slice(5, 7)) - 1
  return {
    month,
    previousMonth: (month + 11) % 12,
    done: day > 1 ? { from: dayKey(first), to: dayKey(startOfDay(now, undefined, -1)) } : null,
    before: day > 1 ? { from: last(1), to: last(Math.min(day - 1, length)) } : null,
    sameDay: day <= length ? last(day) : null,
  }
}

type MonthFigures = {
  /** Sales of this month's finished days. */
  done: number
  /** Today's sales, all of it and by the hour. */
  today: number
  todayHours: number[]
  /** Sales of last month's matching finished days. */
  before: number
  /** Last month's same day by the hour; null when it had no such day. */
  sameDayHours: number[] | null
  /** The hour now, 0 to 23. */
  hour: number
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)

/**
 * The month until now against last month until the same time. The change counts finished hours
 * only, on both sides; null when last month had sold nothing by then.
 */
export function monthSoFar(f: MonthFigures) {
  const now = f.done + f.today
  const previous = f.before + sum((f.sameDayHours ?? []).slice(0, f.hour))
  const fair = f.done + sum(f.todayHours.slice(0, f.hour))
  return { now, previous, change: changePercent(fair, previous) }
}

/** A fall up to this many percent is a quiet month, not an alarm. */
const SMALL_FALL = 10

export function monthTone(change: number): 'ok' | 'idle' | 'bad' {
  if (change > 0) return 'ok'
  return change >= -SMALL_FALL ? 'idle' : 'bad'
}
