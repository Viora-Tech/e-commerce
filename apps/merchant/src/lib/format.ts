import { formatInZone, startOfDay } from '@commerce/dates'
import { formatMoney, formatNumber } from '@commerce/money'

/** Paise as rupees, e.g. 449900 -> "₹4,499". */
export function money(paise: number): string {
  return formatMoney(paise, 'INR')
}

export function count(n: number): string {
  return formatNumber(n, { locale: 'en-IN' })
}

/** "2:14 pm", in the store's zone (IST). */
export function clock(at: Date | string): string {
  return formatInZone(at, { hour: 'numeric', minute: '2-digit' })
}

/** "SUN 14 DEC" for the page eyebrow. */
export function eyebrowDate(at: Date = new Date()): string {
  return formatInZone(at, { weekday: 'short', day: 'numeric', month: 'short' }).toUpperCase()
}

/** "14 Dec" for an older order group. */
export function shortDate(at: Date | string): string {
  return formatInZone(at, { day: 'numeric', month: 'short' })
}

/** 0 today, 1 yesterday, 2+ older (IST days). */
export function daysAgo(at: Date | string, now: Date = new Date()): number {
  const when = new Date(at).getTime()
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

/** The hour now in the store's zone, 0-23, for "Good morning". */
export function istHour(at: Date = new Date()): number {
  return Number(formatInZone(at, { hour: 'numeric', hourCycle: 'h23' })) % 24
}
