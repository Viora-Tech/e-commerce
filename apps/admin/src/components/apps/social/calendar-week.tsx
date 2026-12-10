'use client'

import { Plus } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import Link from '@/components/layout/link'
import { socialContent } from '@/data/social'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import { clock, localKey, planTime, startOfDay, weekDays } from './calendar-dates'
import CalendarPostChip from './calendar-post-chip'
import type { SocialPost } from './social-types'

type Slot = { from: number; to: number }

type CalendarWeekProps = {
  anchor: Date
  byDay: Map<string, SocialPost[]>
  timeOf: (post: SocialPost) => string
  /** Best-time bands to show on each day (weekday / weekend), or null when the toggle is off. */
  bestTimes: { weekday: Slot[]; weekend: Slot[] } | null
}

const newPostHref = (day: Date) =>
  `${routes.apps.page('social', 'posts', 'new')}?at=${encodeURIComponent(planTime(day).toISOString())}`

/**
 * Predis's week view: a column per day with its post count, picture cards with time and
 * networks, a "Plan a post" slot, and the best-time bands when that toggle is on.
 */
export default function CalendarWeek({ anchor, byDay, timeOf, bestTimes }: CalendarWeekProps) {
  // Hooks
  const copy = useCopy(socialContent)

  // Render logic
  const c = copy.calendar
  const today = startOfDay(new Date())

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-7">
      {weekDays(anchor).map((day) => {
        const key = localKey(day)
        const posts = byDay.get(key) ?? []
        const weekend = day.getDay() === 0 || day.getDay() === 6
        const bands = bestTimes ? (weekend ? bestTimes.weekend : bestTimes.weekday) : []
        const isToday = key === localKey(today)
        return (
          <div
            key={key}
            className={cn(
              'flex min-h-[12rem] flex-col gap-2 rounded-lg border border-border bg-card p-2 shadow-[var(--shadow-card)]',
              isToday && 'ring-2 ring-primary/40',
            )}
          >
            <div className="flex items-baseline justify-between px-0.5">
              <span className="text-caption font-medium text-foreground">
                {c.weekdays[day.getDay()]} {day.getDate()}
              </span>
              <span className="text-caption text-muted-foreground tabular-nums">
                {posts.length}
              </span>
            </div>
            {bands.length ? (
              <div className="flex flex-wrap gap-1">
                {bands.map((b) => (
                  <span
                    key={b.from}
                    className="rounded-sm bg-success-soft px-1.5 py-0.5 text-caption text-success tabular-nums"
                  >
                    {clock(b.from)}-{clock(b.to)}
                  </span>
                ))}
              </div>
            ) : null}
            {posts.map((p) => (
              <CalendarPostChip key={p.id} post={p} time={timeOf(p)} variant="card" />
            ))}
            {day < today ? null : (
              <Link
                href={newPostHref(day)}
                className="mt-auto flex items-center justify-center gap-1 rounded-md border border-dashed border-border py-2 text-caption text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <Plus className="size-3.5" />
                {c.planHere}
              </Link>
            )}
          </div>
        )
      })}
    </div>
  )
}
