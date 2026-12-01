'use client'

import { BadgePercent, CalendarIcon, type IconComponent, TargetIcon } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import type { ReactNode } from 'react'
import { rolloutsContent } from '@/data/rollouts'
import { useCopy } from '@/hooks/use-copy'

type RolloutsEmptyProps = {
  /** Create rollout, for members who may make one. */
  action: ReactNode
}

/** Day marks along the picture's top, as Shopify's ("1 5 9 13 …"). */
const DAYS = [1, 5, 9, 13, 17, 21, 25, 29]

/** Each bar: the day columns it runs over, and its tone. */
const BARS = [
  {
    key: 'launch',
    place: 'col-span-4 col-start-5 row-start-1',
    tone: 'border-warning-border bg-warning-soft text-warning',
  },
  {
    key: 'event',
    place: 'col-span-2 col-start-1 row-start-2',
    tone: 'border-violet-border bg-violet-soft text-violet',
  },
  {
    key: 'treatment',
    place: 'col-span-3 col-start-3 row-start-3',
    tone: 'border-info-border bg-info-soft text-info',
  },
  {
    key: 'control',
    place: 'col-span-3 col-start-3 row-start-4',
    tone: 'border-success-border bg-success-soft text-success',
  },
] as const

/**
 * Rollouts with none made yet, as Shopify's page: no card, a large two-line headline on the left
 * with its line, Create rollout and three feature lines; a small timeline of Launch, Event,
 * Treatment and Control bars on the right (hidden on phones).
 */
export default function RolloutsEmpty({ action }: RolloutsEmptyProps) {
  // Hooks
  const { empty: copy } = useCopy(rolloutsContent)

  // Render logic
  const points: { key: string; icon: IconComponent; text: string }[] = [
    { key: 'schedule', icon: CalendarIcon, text: copy.points.schedule },
    { key: 'event', icon: BadgePercent, text: copy.points.event },
    { key: 'test', icon: TargetIcon, text: copy.points.test },
  ]

  return (
    <div className="mx-auto grid w-full max-w-[75rem] items-center gap-10 py-10 lg:grid-cols-2 lg:py-24">
      <div className="flex max-w-[26rem] flex-col gap-4 lg:ml-auto lg:mr-6">
        <h2 className="text-[1.75rem] leading-tight font-semibold text-ink-strong">
          {copy.heading}
        </h2>
        <p className="text-body text-muted-foreground">{copy.body}</p>
        <div>{action}</div>
        <ul className="mt-4 flex flex-col gap-4">
          {points.map((p) => {
            const Icon = p.icon
            return (
              <li key={p.key} className="flex items-center gap-3 text-body text-ink-strong">
                <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                {p.text}
              </li>
            )
          })}
        </ul>
      </div>
      <div aria-hidden="true" className="hidden max-w-[26rem] flex-col gap-2 lg:flex">
        <div className="grid grid-cols-8 text-center text-caption text-muted-foreground">
          {DAYS.map((d, i) => (
            <span
              key={d}
              className={cn(
                'mx-auto flex size-5 items-center justify-center rounded-full',
                i === 0 && 'bg-foreground text-background',
              )}
            >
              {d}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-8 gap-y-2 border-l border-border pt-2">
          {BARS.map((b) => (
            <span
              key={b.key}
              className={cn(
                'flex h-6 items-center rounded-full border px-3 text-caption font-medium',
                b.place,
                b.tone,
              )}
            >
              {copy.bars[b.key]}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}
