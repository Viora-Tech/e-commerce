/** SOURCE OF TRUTH: serialKey, parseSerialList, SERIAL_STATUSES, SERIAL_TABS, warrantyDaysLeft — WHAT: how a scanned serial is compared, how a pasted list becomes serials, the states of a unit and what the Serial numbers tabs show / WHY: the admin, the app and the API must read a scan the same way, so this has no database import (`@commerce/core/serials`) */
import { DEFAULT_TIME_ZONE, dayKey } from '@commerce/dates'

export {
  cleanPrefix,
  makeNumber,
  prefixProblem,
  SERIAL_NUMBERS_MAX,
  SERIAL_PREFIX_MAX,
} from './number-rules'

/** `sold` reads "With customer" on screen. The column's check (migration 0310) lists the same. */
export const SERIAL_STATUSES = ['in_stock', 'sold', 'returned', 'replaced', 'written_off'] as const
export type SerialStatus = (typeof SERIAL_STATUSES)[number]

/** The tabs of Stock › Serial numbers; `all` also holds the units staff removed. */
export const SERIAL_TABS = ['all', 'in_stock', 'sold', 'replaced', 'returned'] as const
export type SerialTab = (typeof SERIAL_TABS)[number]

export const SERIAL_LENGTH_MAX = 100

/** The serial as it is kept: what was scanned, without the spaces and line ends around it. */
export const cleanSerial = (raw: string): string => raw.replace(/\p{C}/gu, '').trim()

/** What two scans are compared by: upper case and no spaces, so "hl24k 00871" is "HL24K00871". */
export const serialKey = (raw: string): string => cleanSerial(raw).replace(/\s+/g, '').toUpperCase()

/** A pasted list, one serial per line (commas, semicolons and tabs also separate them). */
export const parseSerialList = (text: string): string[] =>
  text
    .split(/[\r\n,;\t]+/)
    .map(cleanSerial)
    .filter((s) => s !== '')

/** Cover left on a unit: whole days, counted on the shop's calendar; 0 on its last day. */
export function warrantyDaysLeft(
  endsAt: Date,
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): number {
  const day = (at: Date) => Date.parse(`${dayKey(at, timeZone)}T00:00:00Z`)
  return Math.max(0, Math.round((day(endsAt) - day(now)) / 86_400_000))
}
