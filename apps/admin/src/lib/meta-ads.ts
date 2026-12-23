/**
 * Ads results helpers for the admin: the range kept in the address (so the overview, the
 * campaign list and a campaign keep the same days), Ads Manager links, and the chip tone of a
 * budget hint. Pure: no React, no server code.
 */
import type { BudgetHint } from '@commerce/core'
import type { ChipTone } from '@/components/status/tone'
import { type HomeRange, type RangePreset, rangeFor, spanDays } from './home-range'

/** The presets the Ads results picker lists (Figma 1428:26156). */
export const ADS_PRESETS = [
  'today',
  'yesterday',
  '7d',
  '30d',
  'thisMonth',
  'lastMonth',
  'custom',
] as const satisfies readonly RangePreset[]

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** The range in `?from=&to=`, else the last 30 days. */
export function adsRangeOf(params: URLSearchParams | null, now = new Date()): HomeRange {
  const from = params?.get('from') ?? ''
  const to = params?.get('to') ?? ''
  if (DAY.test(from) && DAY.test(to) && from <= to) return { preset: 'custom', from, to }
  return rangeFor('30d', now)
}

/** A link that keeps the picked range. */
export function withRange(href: string, range: { from: string; to: string }): string {
  return `${href}?${new URLSearchParams({ from: range.from, to: range.to })}`
}

export const rangeDays = (range: { from: string; to: string }) => spanDays(range.from, range.to)

/** Meta's numeric account id (`act_123` → `123`), for Ads Manager links. */
const numeric = (adAccountId: string | null) => (adAccountId ?? '').replace(/^act_/, '')

/** Ads Manager on this ad account, or one campaign in it. Opens Meta, never changes anything. */
export function adsManagerUrl(adAccountId: string | null, campaignId?: string): string {
  const q = new URLSearchParams()
  if (adAccountId) q.set('act', numeric(adAccountId))
  if (campaignId) q.set('selected_campaign_ids', campaignId)
  const qs = q.toString()
  return `https://adsmanager.facebook.com/adsmanager/manage/campaigns${qs ? `?${qs}` : ''}`
}

export const HINT_TONE: Record<BudgetHint, ChipTone> = {
  raise: 'success',
  keep: 'neutral',
  lower: 'danger',
  not_enough: 'neutral',
}

/** Meta's `effective_status` in three words: active, paused, or off (deleted, archived...). */
export function campaignStatus(status: string): 'active' | 'paused' | 'other' {
  if (status === 'ACTIVE') return 'active'
  if (status.includes('PAUSED')) return 'paused'
  return 'other'
}

/** "₹4.63" for a return per ₹1, or the dash. */
export function perRupeeText(
  v: number | null,
  money: (paise: number) => string,
  none: string,
): string {
  return v === null ? none : money(Math.round(v * 100))
}
