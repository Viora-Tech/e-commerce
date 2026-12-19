/** SOURCE OF TRUTH: the app's pickup days and times
 * WHAT:  The three days offered, today's cut-off, the start times and what a refusal says; the
 *        admin's rules (create-shipment/pickup-plan.ts). Pure.
 * WHERE: components/pickup-sheet.tsx.
 */
import { dayKey, wallClock } from '@commerce/dates'

const DAY_MS = 24 * 60 * 60 * 1000
/** Couriers stop taking same-day pickups at about 2 pm in India (Delhivery's cut-off). */
const CUTOFF_HOUR = 14

export type PickupDay = {
  /** "YYYY-MM-DD" */
  date: string
  /** 0 today, 1 tomorrow, 2 or 3 the working day after. */
  offset: number
  pastCutoff: boolean
}

const isSunday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() === 0

/** Today, tomorrow and the next working day; today is closed from 2 pm in the store's clock. */
export function pickupDays(now: Date = new Date()): PickupDay[] {
  const key = (offset: number) => dayKey(new Date(now.getTime() + offset * DAY_MS))
  const late = wallClock(now).getUTCHours() >= CUTOFF_HOUR
  return [0, 1, isSunday(key(2)) ? 3 : 2].map((offset) => ({
    date: key(offset),
    offset,
    pastCutoff: offset === 0 && late,
  }))
}

/** Start times on the half hour, 09:00 to 19:00. */
export const PICKUP_TIMES = Array.from({ length: 21 }, (_, i) => {
  const minutes = 9 * 60 + i * 30
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
})

export const DEFAULT_PICKUP_TIME = '14:00'

/** "14:00" -> "2:00 pm". */
export function timeWords(time: string): string {
  const [h = 0, m = 0] = time.split(':').map(Number)
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
}

/** The day the sheet starts on: the first open day with a pickup to join, else the first open. */
export function startingDay(days: PickupDay[], booked: ReadonlySet<string>): string {
  const open = days.filter((d) => !d.pastCutoff)
  return (open.find((d) => booked.has(d.date)) ?? open[0] ?? days[0])?.date ?? ''
}

type PickupAnswer = { status: string; error?: string | null }

/**
 * How a request went. A courier's refusal is recorded, not thrown; `requested` is a courier with
 * no pickup call, where the store still has to arrange it.
 */
export function pickupOutcome(answers: readonly PickupAnswer[]): {
  kind: 'booked' | 'recorded' | 'failed'
  error: string | null
} {
  const failed = answers.find((a) => a.status === 'failed')
  if (failed || answers.length === 0)
    return { kind: 'failed', error: failed?.error?.trim() || null }
  return {
    kind: answers.some((a) => a.status === 'requested') ? 'recorded' : 'booked',
    error: null,
  }
}
