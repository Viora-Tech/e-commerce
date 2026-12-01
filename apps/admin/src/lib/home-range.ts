/**
 * The Home analytics card's date ranges (Figma 580:692, "Today ▾"): the presets on the left of
 * the picker and how each turns into an IST from–to pair. Pure, so the server can render the
 * first range and the picker can recompute on the client.
 */
import { IST_OFFSET_MS } from '@commerce/dates'

export const RANGE_PRESETS = [
  'today',
  'yesterday',
  '7d',
  '30d',
  'thisMonth',
  'lastMonth',
  'thisQuarter',
  'thisFy',
  'diwali',
  'festive',
  'custom',
] as const

export type RangePreset = (typeof RANGE_PRESETS)[number]

/** What the dashed line compares against (the API's `compare`). */
export type RangeCompare = 'previous' | 'year' | 'none'

export type HomeRange = { preset: RangePreset; from: string; to: string }

const DAY_MS = 86_400_000

/** Diwali (Lakshmi Puja) by year; the "Diwali week" preset is the three days either side. */
const DIWALI: Record<number, string> = {
  2024: '2024-11-01',
  2025: '2025-10-20',
  2026: '2026-11-08',
  2027: '2027-10-29',
  2028: '2028-10-17',
  2029: '2029-11-05',
  2030: '2030-10-26',
}

/** Today's date in India as YYYY-MM-DD. */
export function istToday(now = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10)
}

/** An ISO date moved by whole days. */
export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

/** Whole days from `from` to `to`, both counted. */
export function spanDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1
}

function earlier(a: string, b: string): string {
  return a < b ? a : b
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** A preset as dates, ending no later than today. `custom` keeps the last range. */
function presetRange(preset: RangePreset, now = new Date()): { from: string; to: string } {
  const today = istToday(now)
  const year = Number(today.slice(0, 4))
  const month = Number(today.slice(5, 7))
  switch (preset) {
    case 'yesterday': {
      const day = addDays(today, -1)
      return { from: day, to: day }
    }
    case '7d':
      return { from: addDays(today, -6), to: today }
    case '30d':
      return { from: addDays(today, -29), to: today }
    case 'thisMonth':
      return { from: `${today.slice(0, 7)}-01`, to: today }
    case 'lastMonth': {
      const firstThis = `${today.slice(0, 7)}-01`
      const lastPrev = addDays(firstThis, -1)
      return { from: `${lastPrev.slice(0, 7)}-01`, to: lastPrev }
    }
    case 'thisQuarter': {
      const startMonth = Math.floor((month - 1) / 3) * 3 + 1
      return { from: `${year}-${pad(startMonth)}-01`, to: today }
    }
    case 'thisFy': {
      /* India's financial year starts on 1 April. */
      const fyYear = month >= 4 ? year : year - 1
      return { from: `${fyYear}-04-01`, to: today }
    }
    case 'diwali': {
      const thisYear = DIWALI[year]
      const day = thisYear && thisYear <= today ? thisYear : (DIWALI[year - 1] ?? thisYear ?? today)
      return { from: addDays(day, -3), to: earlier(addDays(day, 3), today) }
    }
    case 'festive': {
      /* September to November, this year once it has begun, else last year's. */
      const festiveYear = today >= `${year}-09-01` ? year : year - 1
      return { from: `${festiveYear}-09-01`, to: earlier(`${festiveYear}-11-30`, today) }
    }
    default:
      return { from: today, to: today }
  }
}

export function rangeFor(preset: RangePreset, now = new Date()): HomeRange {
  return { preset, ...presetRange(preset, now) }
}

/** Remembers the Home card's range and comparison until the member picks another (a year). */
export const HOME_RANGE_COOKIE = 'koo_home_range'
export const HOME_RANGE_MAX_AGE = 60 * 60 * 24 * 365

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const COMPARES: readonly RangeCompare[] = ['previous', 'year', 'none']

/** `preset.from.to.compare`, safe as a cookie value. */
export function encodeHomeRange(range: HomeRange, compare: RangeCompare): string {
  return [range.preset, range.from, range.to, compare].join('.')
}

/**
 * The saved range, or null for a missing or broken cookie. A preset is worked out again for
 * today (last 7 days keeps rolling); only a custom range keeps its saved dates, never past today.
 */
export function decodeHomeRange(
  value: string | undefined,
  now = new Date(),
): { range: HomeRange; compare: RangeCompare } | null {
  const [preset, from, to, compare] = value?.split('.') ?? []
  if (!(RANGE_PRESETS as readonly string[]).includes(preset ?? '')) return null
  if (!COMPARES.includes(compare as RangeCompare)) return null
  const p = preset as RangePreset
  const c = compare as RangeCompare
  if (p !== 'custom') return { range: rangeFor(p, now), compare: c }
  if (!from || !to || !ISO_DAY.test(from) || !ISO_DAY.test(to) || from > to) return null
  const today = istToday(now)
  if (from > today) return null
  return { range: { preset: 'custom', from, to: earlier(to, today) }, compare: c }
}

/** Shopify's "Last [30] [Days] [x] Include today" row in the date picker. */
export const LAST_UNITS = ['days', 'weeks', 'months'] as const
export type LastUnit = (typeof LAST_UNITS)[number]

/**
 * The last `count` days, weeks or months as IST dates, ending today or (without today)
 * yesterday. A month back keeps the day of the month, clamped to a shorter month's last day.
 */
export function lastRange(
  count: number,
  unit: LastUnit,
  includeToday: boolean,
  now = new Date(),
): { from: string; to: string } {
  const n = Math.min(999, Math.max(1, Math.floor(Number.isFinite(count) ? count : 1)))
  const today = istToday(now)
  const to = includeToday ? today : addDays(today, -1)
  if (unit === 'days') return { from: addDays(to, -(n - 1)), to }
  if (unit === 'weeks') return { from: addDays(to, -(n * 7 - 1)), to }
  const [y, m, d] = to.split('-').map(Number) as [number, number, number]
  const monthIndex = y * 12 + (m - 1) - n
  const year = Math.floor(monthIndex / 12)
  const month = (monthIndex % 12) + 1
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const back = `${year}-${pad(month)}-${pad(Math.min(d, lastDay))}`
  return { from: addDays(back, 1), to }
}
