'use client'

import { cn } from '@commerce/ui/lib/utils'
import { useState } from 'react'
import { rolloutsContent } from '@/data/rollouts'
import { useCopy } from '@/hooks/use-copy'
import type { TimelineRollout } from './rollout-page-data'

type RolloutTimelineProps = {
  /** Every rollout with a start; the one on this page is left out. */
  rollouts: TimelineRollout[]
  selfId: string | null
}

const DAY = 86_400_000
/** Shopify's strip: three days back, today, seventeen ahead. */
const BACK = 3
const DAYS = 21
/** Most bars drawn; the rest are counted. */
const MAX_ROWS = 4

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())

/**
 * The strip above "Changes publish", as Shopify's rollout page: three weeks of days with today
 * marked, and a bar for each other rollout in that period (an event from start to end, a launch
 * on its day), so a merchant sees what else goes live around this one.
 */
export default function RolloutTimeline({ rollouts, selfId }: RolloutTimelineProps) {
  // Hooks
  const {
    form: { timeline: copy },
  } = useCopy(rolloutsContent)
  // Fixed at first render, so the strip does not move while the page is open.
  const [from] = useState(() => new Date(startOfDay(new Date()).getTime() - BACK * DAY))

  // Helpers
  const pct = (t: number) => ((t - from.getTime()) / (DAYS * DAY)) * 100

  // Render logic
  const to = from.getTime() + DAYS * DAY
  const days = Array.from({ length: DAYS }, (_, i) => new Date(from.getTime() + i * DAY))
  const shown = rollouts
    .filter((r) => r.id !== selfId)
    .map((r) => {
      const start = new Date(r.startsAt).getTime()
      const end = r.endsAt ? new Date(r.endsAt).getTime() : start + DAY / 2
      return { ...r, start, end: Math.max(end, start + DAY / 2) }
    })
    .filter((r) => r.start < to && r.end > from.getTime())
    .sort((a, b) => a.start - b.start)
  const more = shown.length - MAX_ROWS

  return (
    <section className="flex flex-col gap-2" aria-label={copy.label}>
      <div className="grid grid-cols-[repeat(21,minmax(0,1fr))] text-center">
        {days.map((d, i) => {
          const today = i === BACK
          const month = i === 0 || d.getDate() === 1
          return (
            <div key={d.getTime()} className="flex flex-col items-center gap-0.5">
              <span className="h-4 text-[0.625rem] uppercase leading-4 text-muted-foreground">
                {month ? d.toLocaleString('en-IN', { month: 'short' }) : ''}
              </span>
              <span
                className={cn(
                  'flex size-6 items-center justify-center rounded-full text-caption tabular-nums',
                  today ? 'bg-foreground font-medium text-background' : 'text-muted-foreground',
                )}
              >
                {d.getDate()}
              </span>
            </div>
          )
        })}
      </div>
      <div className="relative min-h-16 rounded-md border border-border">
        <div className="pointer-events-none absolute inset-0 grid grid-cols-[repeat(21,minmax(0,1fr))]">
          {days.map((d, i) => (
            <span
              key={d.getTime()}
              className={cn(
                'border-l border-border/60',
                i === 0 && 'border-l-0',
                i === BACK && 'border-foreground/40',
              )}
            />
          ))}
        </div>
        {shown.length === 0 ? (
          <p className="relative flex min-h-16 items-center justify-center text-caption text-muted-foreground">
            {copy.none}
          </p>
        ) : (
          <ul className="relative flex flex-col gap-1 py-2">
            {shown.slice(0, MAX_ROWS).map((r) => {
              const left = Math.max(0, pct(r.start))
              const right = Math.min(100, pct(r.end))
              return (
                <li key={r.id} className="relative h-6">
                  <span
                    title={`${r.name} · ${copy.kinds[r.kind]}`}
                    className={cn(
                      'absolute inset-y-0 flex min-w-6 items-center truncate rounded-full px-2 text-caption font-medium',
                      r.kind === 'event'
                        ? 'bg-primary/15 text-foreground'
                        : 'bg-secondary text-secondary-foreground',
                    )}
                    style={{ left: `${left}%`, width: `${Math.max(right - left, 4)}%` }}
                  >
                    {r.name}
                  </span>
                </li>
              )
            })}
          </ul>
        )}
      </div>
      {more > 0 ? <p className="text-caption text-muted-foreground">{copy.more(more)}</p> : null}
    </section>
  )
}
