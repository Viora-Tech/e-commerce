/** SOURCE OF TRUTH: a deal in a few words — WHAT: "1 · 2 (−10%) · 3 (−15%)", "6 products", the line under a deal's name, its status colour and a percent change / WHY: the Deals list, the deal's page and its Summary say them the same way */
import type { DealInput, DealState, DealTier } from '@commerce/core/quantity-breaks'
import type { ChipTone } from '@/components/status/tone'
import type { quantityBreaksContent } from '@/data/quantity-breaks'
import type { Formatters } from '@/lib/format'
import type { LoadedDeal } from './deal-form'

type Copy = typeof quantityBreaksContent

export const STATE_TONE: Record<DealState, ChipTone> = {
  active: 'success',
  scheduled: 'info',
  ended: 'neutral',
  paused: 'attention',
}

export function tiersLine(tiers: readonly DealTier[], copy: Copy, f: Formatters): string {
  return tiers
    .map((t) => {
      if (t.value === 0) return String(t.quantity)
      const worth = t.method === 'percent' ? f.number(t.value / 100) : f.money(t.value)
      return copy.tierDrop[t.method](t.quantity, worth)
    })
    .join(' · ')
}

export function scopeLine(appliesTo: DealInput['appliesTo'], count: number, copy: Copy): string {
  return appliesTo === 'all' ? copy.scope.all : copy.scope[appliesTo](count)
}

/** What sets the deal apart, under its name: when it starts or ended, else its badge. */
export function dealSub(d: LoadedDeal, copy: Copy, f: Formatters): string {
  if (d.state === 'scheduled' && d.startsAt) return copy.sub.starts(f.dateTime(d.startsAt))
  if (d.state === 'ended' && d.endsAt) return copy.sub.ended(f.date(d.endsAt))
  const badge = d.tiers.find((t) => t.badge)
  const badged = badge ? copy.sub.badge(badge.badge, badge.quantity) : ''
  return [badged, d.together ? copy.sub.together : ''].filter(Boolean).join(' · ')
}

/** Whole percent up or down; null with nothing to compare against. */
export const changeOf = (now: number | null, before: number | null): number | null =>
  now === null || !before ? null : Math.round(((now - before) / before) * 100)
