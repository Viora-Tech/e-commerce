/**
 * Server-side twin of the analytics range parsers, so `page.tsx` can run the
 * first query on the server and hand the client a filled page.
 */
import { formatPercent } from '@commerce/money'
import {
  addDays,
  type HomeRange,
  istToday,
  RANGE_PRESETS,
  type RangeCompare,
  type RangePreset,
  rangeFor,
  spanDays,
} from './home-range'
import type { SearchParams } from './list-query'

export type RangeKey = 'today' | '7d' | '30d' | '90d' | 'custom'

export type RangeState = {
  key: RangeKey
  /** ISO dates, only read when `key` is `custom`. */
  from?: string | undefined
  to?: string | undefined
  /** The picker preset a custom span came from ("Yesterday"), for the button's label. */
  preset?: RangePreset | undefined
  /** Shopify's "Compare to"; the previous period when left out. */
  compare?: RangeCompare | undefined
}

export const DEFAULT_RANGE: RangeState = { key: '30d' }

const KEYS: readonly RangeKey[] = ['today', '7d', '30d', '90d', 'custom']
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v
}

/** Reads `?range=` (and `?from=`/`?to=` for a custom span) into a range the router accepts. */
export function parseRange(sp: SearchParams): RangeState {
  const compare = parseCompare(first(sp.compare))
  const extra = compare ? { compare } : {}
  const key = first(sp.range)
  if (!key || !(KEYS as readonly string[]).includes(key)) return { ...DEFAULT_RANGE, ...extra }
  if (key !== 'custom') return { key: key as RangeKey, ...extra }
  const from = first(sp.from)
  const to = first(sp.to)
  if (!from || !to || !ISO_DATE.test(from) || !ISO_DATE.test(to)) {
    return { ...DEFAULT_RANGE, ...extra }
  }
  const preset = first(sp.preset)
  const named =
    preset && (RANGE_PRESETS as readonly string[]).includes(preset)
      ? { preset: preset as RangePreset }
      : {}
  return from <= to
    ? { key: 'custom', from, to, ...named, ...extra }
    : { key: 'custom', from: to, to: from, ...extra }
}

function parseCompare(value: string | undefined): RangeCompare | undefined {
  return value === 'year' || value === 'none' ? value : undefined
}

/** Query string for a range, empty for the default so clean URLs stay clean. */
export function rangeQuery(range: RangeState): string {
  const parts: string[] = []
  if (range.key === 'custom') {
    parts.push(`range=custom&from=${range.from}&to=${range.to}`)
    if (range.preset && range.preset !== 'custom') parts.push(`preset=${range.preset}`)
  } else if (range.key !== DEFAULT_RANGE.key) {
    parts.push(`range=${range.key}`)
  }
  if (range.compare && range.compare !== 'previous') parts.push(`compare=${range.compare}`)
  return parts.length > 0 ? `?${parts.join('&')}` : ''
}

export function sameRange(a: RangeState, b: RangeState): boolean {
  return (
    a.key === b.key &&
    a.from === b.from &&
    a.to === b.to &&
    (a.compare ?? 'previous') === (b.compare ?? 'previous')
  )
}

/** The range as the API reads it: the label-only preset left out. */
export function apiRange(range: RangeState): Omit<RangeState, 'preset'> {
  const { preset: _preset, ...rest } = range
  return rest
}

/** "12 Sept" for chart and table labels; ISO dates come from the service. */
const shortDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' })

export function formatDay(iso: string): string {
  return shortDate.format(new Date(`${iso}T00:00:00`))
}

export function formatRate(value: number): string {
  return formatPercent(value, { maximumFractionDigits: 1 })
}

/** The range as the shared date picker's preset and from–to pair. */
export function toHomeRange(range: RangeState, now = new Date()): HomeRange {
  if (range.key === 'custom' && range.from && range.to) {
    return { preset: range.preset ?? 'custom', from: range.from, to: range.to }
  }
  if (range.key === '90d') {
    const to = istToday(now)
    return { preset: 'custom', from: addDays(to, -89), to }
  }
  return rangeFor(range.key === 'custom' ? '30d' : range.key, now)
}

/** A picked range back as the URL's range: the quick keys stay keys, anything else is custom. */
export function fromHomeRange(picked: HomeRange, compare: RangeState['compare']): RangeState {
  const extra = compare && compare !== 'previous' ? { compare } : {}
  if (picked.preset === 'today' || picked.preset === '7d' || picked.preset === '30d') {
    return { key: picked.preset, ...extra }
  }
  return { key: 'custom', from: picked.from, to: picked.to, preset: picked.preset, ...extra }
}

/** The span the dashed line compares against, as ISO dates (null when comparing is off). */
export function comparedSpan(range: RangeState): { from: string; to: string } | null {
  const compare = range.compare ?? 'previous'
  if (compare === 'none') return null
  const { from, to } = toHomeRange(range)
  if (compare === 'year') {
    const back = (iso: string) =>
      `${Number(iso.slice(0, 4)) - 1}${iso.slice(4) === '-02-29' ? '-02-28' : iso.slice(4)}`
    return { from: back(from), to: back(to) }
  }
  const days = spanDays(from, to)
  return { from: addDays(from, -days), to: addDays(from, -1) }
}
