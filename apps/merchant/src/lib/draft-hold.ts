import { startOfDay } from '@commerce/dates'
import { daysAgo } from './format'
import { serverDate } from './server-date'

const SIX_PM_MS = 18 * 3_600_000

/** How long "Keep the items" holds them: tomorrow, 6 pm in the store's zone. */
export const holdUntil = (now: Date = new Date()): Date =>
  new Date(startOfDay(now, undefined, 1).getTime() + SIX_PM_MS)

/** The end of a hold that still runs, else null. */
export function liveHold(at: Date | string | null | undefined, now: Date = new Date()) {
  const until = at ? serverDate(at) : null
  return until && until.getTime() > now.getTime() ? until : null
}

/** Which day a coming time falls on, for words. */
export function comingDay(at: Date, now: Date = new Date()): 'today' | 'tomorrow' | 'later' {
  if (daysAgo(at, now) !== 0) return 'later'
  if (at.getTime() < startOfDay(now, undefined, 1).getTime()) return 'today'
  return at.getTime() < startOfDay(now, undefined, 2).getTime() ? 'tomorrow' : 'later'
}
