import { dayStart, formatInZone, startOfDay, wallClock } from '@commerce/dates'
import { formatMoney, formatNumber } from '@commerce/money'
import { serverDate } from './server-date'

/** Paise as rupees, e.g. 449900 -> "₹4,499". */
export function money(paise: number): string {
  return formatMoney(paise, 'INR')
}

export function count(n: number): string {
  return formatNumber(n, { locale: 'en-IN' })
}

/** A filter pill's count: nothing while unknown or zero, "999+" past three digits. */
export function tabCount(n: number | undefined): string | undefined {
  if (!n) return undefined
  return n > 999 ? '999+' : String(n)
}

/** "2:14 pm", in the store's zone (IST). */
export function clock(at: Date | string): string {
  return formatInZone(serverDate(at), { hour: 'numeric', minute: '2-digit' })
}

/** "SUN 14 DEC" for the page eyebrow. */
export function eyebrowDate(at: Date = new Date()): string {
  return formatInZone(serverDate(at), {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).toUpperCase()
}

/** "14 Dec" for an older order group. */
export function shortDate(at: Date | string): string {
  return formatInZone(serverDate(at), { day: 'numeric', month: 'short' })
}

/** "14 Dec 2027", where the year matters (a warranty's end). */
export function longDate(at: Date | string): string {
  return formatInZone(serverDate(at), { day: 'numeric', month: 'short', year: 'numeric' })
}

/** "Mon, 21 Dec" for a day the server names ("2026-12-21"). */
export function dayWords(day: string): string {
  return formatInZone(dayStart(day), { weekday: 'short', day: 'numeric', month: 'short' })
}

/** 0 today, 1 yesterday, 2+ older (IST days). */
export function daysAgo(at: Date | string, now: Date = new Date()): number {
  const when = serverDate(at).getTime()
  if (when >= startOfDay(now).getTime()) return 0
  if (when >= startOfDay(now, undefined, -1).getTime()) return 1
  return 2
}

/** Initials for an avatar: "Arjun Mehta" -> "AM". */
export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('')
}

const WEEKDAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const

export type Weekday = (typeof WEEKDAYS)[number]

/** Today's weekday in the store's zone, as a key into the copy's weekday names. */
export function istWeekday(at: Date = new Date()): Weekday {
  return WEEKDAYS[wallClock(serverDate(at)).getUTCDay()] ?? 'sunday'
}

/** "1st", "2nd", "3rd", "4th", "11th". */
export function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13
  const end = teen ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
  return `${n}${end}`
}

/** The hour now in the store's zone, 0-23, for "Good morning". */
export function istHour(at: Date = new Date()): number {
  return Number(formatInZone(serverDate(at), { hour: 'numeric', hourCycle: 'h23' })) % 24
}

/** A chart bar's time in words: "2 pm" for an hour, "14 Dec" for a day. */
export function barWhen(bar: { key: string; kind: 'hour' | 'day' | 'week' }): string {
  if (bar.kind !== 'hour') return shortDate(dayStart(bar.key))
  const hour = Number(bar.key)
  return `${hour % 12 || 12} ${hour < 12 ? 'am' : 'pm'}`
}
