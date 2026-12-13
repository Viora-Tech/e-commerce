'use client'

import { useEffect, useState } from 'react'
import { blocksKitContent as copy } from '../../data/blocks-kit'
import { BK } from '../blocks-theme/blocks-theme-styles'
import {
  type CountdownMode,
  cutoffAt,
  deadlineAt,
  shortTime,
  type TimeLeft,
  timeLeft,
} from './countdown-time'

export type KitCountdownProps = {
  id?: string | undefined
  mode: CountdownMode
  /** A date and time (ISO, `2026-12-31T18:00+05:30`), for `deadline`. */
  deadline: string
  /** Today's cut-off hour (0 to 23) and the store's offset from UTC in minutes, for `daily`. */
  cutoffHour: number
  offsetMinutes: number
  /** Shown while it runs; `{time}` becomes the time left. */
  before: string
  /** Shown once it has passed (blank hides the block). */
  after: string
  look: 'text' | 'boxes'
}

const target = (
  p: Pick<KitCountdownProps, 'mode' | 'deadline' | 'cutoffHour' | 'offsetMinutes'>,
  now: number,
) => (p.mode === 'daily' ? cutoffAt(now, p.cutoffHour, p.offsetMinutes) : deadlineAt(p.deadline))

/** A countdown to a date or to today's cut-off, ticking every second once the page is live. */
export default function KitCountdown({
  id,
  mode,
  deadline,
  cutoffHour,
  offsetMinutes,
  before,
  after,
  look,
}: KitCountdownProps) {
  // Hooks
  // Null until the browser runs it: the server and the first paint show a placeholder, as the
  // theme does, so the markup never differs between the two.
  const [left, setLeft] = useState<TimeLeft | null | 'pending'>('pending')

  useEffect(() => {
    const when = { mode, deadline, cutoffHour, offsetMinutes }
    const tick = () => setLeft(timeLeft(Date.now(), target(when, Date.now())))
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [mode, deadline, cutoffHour, offsetMinutes])

  // Early returns
  if (left === null && !after) return null

  // Render logic
  const units = copy.countdown.units
  const time = left === 'pending' ? copy.countdown.placeholder : left ? shortTime(left, units) : ''
  const boxes =
    look === 'boxes' && left !== null && left !== 'pending'
      ? ([
          [left.days, units.d],
          [left.hours, units.h],
          [left.minutes, units.m],
          [left.seconds, units.s],
        ] as const)
      : null

  return (
    <span data-block-id={id} className={`${BK.body} inline-flex items-center gap-2`}>
      {left === null ? (
        after
      ) : boxes ? (
        boxes.map(([n, unit]) => (
          <span
            key={unit}
            className="inline-flex min-w-12 flex-col items-center rounded-(--radius) border-(length:--border-width) border-(--border) px-2 py-1 tabular-nums"
          >
            <span className="font-(family-name:--font-heading) text-xl">
              {String(n).padStart(2, '0')}
            </span>
            <span className="text-(--muted-foreground) text-xs">{unit}</span>
          </span>
        ))
      ) : (
        <span className="tabular-nums">{before.replace('{time}', time)}</span>
      )}
    </span>
  )
}
