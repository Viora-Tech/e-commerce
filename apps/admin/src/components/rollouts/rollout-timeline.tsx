'use client'

import { ChevronLeftIcon, ChevronRightIcon } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import Link from '@/components/layout/link'
import { rolloutsContent } from '@/data/rollouts'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { RolloutFormState } from './rollout-form-state'
import type { TimelineRollout } from './rollout-page-data'

type RolloutTimelineProps = {
  /** Every rollout with a start; the one on this page is left out. */
  rollouts: TimelineRollout[]
  selfId: string | null
  /** This rollout's own dates (`yyyy-mm-ddThh:mm`), drawn as the highlighted bar. */
  form: Pick<RolloutFormState, 'kind' | 'startsAt' | 'endsAt'>
  startDisabled: boolean
  endDisabled: boolean
  /** A day was clicked: the new start and/or end. */
  onPick: (patch: Partial<Pick<RolloutFormState, 'startsAt' | 'endsAt'>>) => void
}

const DAY = 86_400_000
/** Shopify's strip: three days back, today, seventeen ahead; the arrows move it a week. */
const BACK = 3
const DAYS = 21
const STEP = 7
/** Most bars drawn; the rest are counted. */
const MAX_ROWS = 4
const START_TIME = '09:00'
const END_TIME = '23:59'

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const pad = (n: number) => String(n).padStart(2, '0')
const dayValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
/** A form value's local time in ms, or null when empty. */
const timeOf = (value: string) => (value ? new Date(value).getTime() : null)

/**
 * The strip above "Changes publish", as Shopify's rollout page: three weeks of days with today
 * marked, this rollout as a highlighted bar and a bar for each other rollout (an event from start
 * to end, a launch on its day). A day is clickable: for a launch it sets the publish day; for an
 * event the first click sets the start and the next later click the end. Another rollout's bar
 * opens it. The arrows move the strip a week (owner, 1 Dec 2026: "we cannot interact with that").
 */
export default function RolloutTimeline({
  rollouts,
  selfId,
  form,
  startDisabled,
  endDisabled,
  onPick,
}: RolloutTimelineProps) {
  // Hooks
  const {
    form: { timeline: copy },
  } = useCopy(rolloutsContent)
  // Today, fixed at first render, so the strip does not move by itself while the page is open.
  const [today] = useState(() => startOfDay(new Date()))
  const [offset, setOffset] = useState(0)

  // Helpers
  const from = today.getTime() + (offset - BACK) * DAY
  const to = from + DAYS * DAY
  const pct = (t: number) => ((t - from) / (DAYS * DAY)) * 100
  const keepTime = (value: string, fallback: string) => value.slice(11, 16) || fallback

  // Event handlers
  const handleDay = (d: Date) => {
    const day = dayValue(d)
    const start = timeOf(form.startsAt)
    if (form.kind !== 'event') {
      if (!startDisabled) onPick({ startsAt: `${day}T${keepTime(form.startsAt, START_TIME)}` })
      return
    }
    const wantsEnd =
      startDisabled ||
      (start !== null && !form.endsAt && d.getTime() >= startOfDay(new Date(start)).getTime())
    if (wantsEnd) {
      if (!endDisabled) onPick({ endsAt: `${day}T${keepTime(form.endsAt, END_TIME)}` })
      return
    }
    onPick({ startsAt: `${day}T${keepTime(form.startsAt, START_TIME)}`, endsAt: '' })
  }
  const handleMove = (weeks: number) => setOffset((o) => o + weeks * STEP)

  // Render logic
  const days = Array.from({ length: DAYS }, (_, i) => new Date(from + i * DAY))
  const todayIndex = Math.round((today.getTime() - from) / DAY)
  const selfStart = timeOf(form.startsAt)
  const selfEnd = form.kind === 'event' ? timeOf(form.endsAt) : null
  const self =
    selfStart === null
      ? null
      : { start: selfStart, end: Math.max(selfEnd ?? selfStart + DAY / 2, selfStart + DAY / 2) }
  const showSelf = self !== null && self.start < to && self.end > from
  const shown = rollouts
    .filter((r) => r.id !== selfId)
    .map((r) => {
      const start = new Date(r.startsAt).getTime()
      const end = r.endsAt ? new Date(r.endsAt).getTime() : start + DAY / 2
      return { ...r, start, end: Math.max(end, start + DAY / 2) }
    })
    .filter((r) => r.start < to && r.end > from)
    .sort((a, b) => a.start - b.start)
  const more = shown.length - MAX_ROWS
  const locked = startDisabled && (form.kind !== 'event' || endDisabled)
  const barStyle = (start: number, end: number) => {
    const left = Math.max(0, pct(start))
    const right = Math.min(100, pct(end))
    return { left: `${left}%`, width: `${Math.max(right - left, 4)}%` }
  }

  return (
    <section className="flex flex-col gap-2" aria-label={copy.label}>
      <div className="flex items-end gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7 shrink-0"
          aria-label={copy.earlier}
          onClick={() => handleMove(-1)}
        >
          <ChevronLeftIcon aria-hidden="true" />
        </Button>
        <div className="grid min-w-0 flex-1 grid-cols-[repeat(21,minmax(0,1fr))] text-center">
          {days.map((d, i) => {
            const isToday = i === todayIndex
            const month = i === 0 || d.getDate() === 1
            return (
              <button
                key={d.getTime()}
                type="button"
                disabled={locked}
                onClick={() => handleDay(d)}
                aria-label={copy.pick(
                  d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long' }),
                )}
                className="group flex flex-col items-center gap-0.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
              >
                <span className="h-4 text-[0.625rem] uppercase leading-4 text-muted-foreground">
                  {month ? d.toLocaleString('en-IN', { month: 'short' }) : ''}
                </span>
                <span
                  className={cn(
                    'flex size-6 items-center justify-center rounded-full text-caption tabular-nums transition-colors',
                    isToday
                      ? 'bg-foreground font-medium text-background'
                      : 'text-muted-foreground group-enabled:group-hover:bg-muted group-enabled:group-hover:text-foreground',
                  )}
                >
                  {d.getDate()}
                </span>
              </button>
            )
          })}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7 shrink-0"
          aria-label={copy.later}
          onClick={() => handleMove(1)}
        >
          <ChevronRightIcon aria-hidden="true" />
        </Button>
      </div>
      <div className="relative mx-8 min-h-16 rounded-md border border-border">
        <div className="absolute inset-0 grid grid-cols-[repeat(21,minmax(0,1fr))]">
          {days.map((d, i) => (
            <button
              key={d.getTime()}
              type="button"
              tabIndex={-1}
              aria-hidden="true"
              disabled={locked}
              onClick={() => handleDay(d)}
              className={cn(
                'border-l border-border/60 transition-colors enabled:hover:bg-muted/60 disabled:cursor-default',
                i === 0 && 'border-l-0',
                i === todayIndex && 'border-foreground/40',
              )}
            />
          ))}
        </div>
        {shown.length === 0 && !showSelf ? (
          <p className="pointer-events-none relative flex min-h-16 items-center justify-center text-caption text-muted-foreground">
            {locked ? copy.none : copy.hint}
          </p>
        ) : (
          <ul className="pointer-events-none relative flex flex-col gap-1 py-2">
            {showSelf && self ? (
              <li className="relative h-6">
                <span
                  className="absolute inset-y-0 flex min-w-6 items-center truncate rounded-full bg-primary px-2 text-caption font-medium text-primary-foreground"
                  style={barStyle(self.start, self.end)}
                >
                  {copy.thisRollout}
                </span>
              </li>
            ) : null}
            {shown.slice(0, MAX_ROWS).map((r) => (
              <li key={r.id} className="relative h-6">
                <Link
                  href={routes.rollouts.detail(r.id)}
                  title={`${r.name} · ${copy.kinds[r.kind]}`}
                  className={cn(
                    'pointer-events-auto absolute inset-y-0 flex min-w-6 items-center truncate rounded-full px-2 text-caption font-medium hover:underline',
                    r.kind === 'event'
                      ? 'bg-primary/15 text-foreground'
                      : 'bg-secondary text-secondary-foreground',
                  )}
                  style={barStyle(r.start, r.end)}
                >
                  {r.name}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      {more > 0 ? <p className="text-caption text-muted-foreground">{copy.more(more)}</p> : null}
    </section>
  )
}
