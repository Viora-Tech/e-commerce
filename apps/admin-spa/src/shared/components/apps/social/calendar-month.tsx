'use client'

import { cn } from '@commerce/ui/lib/utils'
import Link from '@/components/layout/link'
import { socialContent } from '@/data/social'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import { localKey, monthGrid, planTime, startOfDay } from './calendar-dates'
import CalendarPostChip from './calendar-post-chip'
import type { SocialPost } from './social-types'

type CalendarMonthProps = {
  anchor: Date
  /** Posts grouped by `localKey` of their time, sorted. */
  byDay: Map<string, SocialPost[]>
  timeOf: (post: SocialPost) => string
}

/** Chips a day cell shows before "+n more". */
const SHOWN = 3

const newPostHref = (day: Date) =>
  `${routes.apps.page('social', 'posts', 'new')}?at=${encodeURIComponent(planTime(day).toISOString())}`

/** The month grid: six weeks, posts as coloured lines, a past-free "Plan a post" on each day. */
export default function CalendarMonth({ anchor, byDay, timeOf }: CalendarMonthProps) {
  // Hooks
  const copy = useCopy(socialContent)

  // Render logic
  const c = copy.calendar
  const today = startOfDay(new Date())

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card shadow-[var(--shadow-card)]">
      <div className="grid grid-cols-7 border-b border-border bg-muted/40">
        {c.weekdays.map((d) => (
          <div key={d} className="px-2 py-2 text-caption font-medium text-muted-foreground">
            {d}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {monthGrid(anchor).map((day) => {
          const key = localKey(day)
          const posts = byDay.get(key) ?? []
          const outside = day.getMonth() !== anchor.getMonth()
          const past = day < today
          const isToday = key === localKey(today)
          return (
            <div
              key={key}
              className={cn(
                'group flex min-h-[6.5rem] flex-col gap-1 border-r border-b border-border p-1.5 [&:nth-child(7n)]:border-r-0',
                outside && 'bg-muted/30',
              )}
            >
              <div className="flex items-center justify-between">
                <span
                  className={cn(
                    'flex size-6 items-center justify-center rounded-full text-caption tabular-nums',
                    isToday
                      ? 'bg-primary font-medium text-primary-foreground'
                      : outside
                        ? 'text-muted-foreground'
                        : 'text-foreground',
                  )}
                >
                  {day.getDate()}
                </span>
                {past ? null : (
                  <Link
                    href={newPostHref(day)}
                    aria-label={c.planHere}
                    className="rounded-sm px-1 text-caption text-link opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                  >
                    +
                  </Link>
                )}
              </div>
              {posts.slice(0, SHOWN).map((p) => (
                <CalendarPostChip key={p.id} post={p} time={timeOf(p)} variant="line" />
              ))}
              {posts.length > SHOWN ? (
                <span className="px-1 text-caption text-muted-foreground">
                  {c.more(posts.length - SHOWN)}
                </span>
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}
