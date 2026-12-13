'use client'

import { useEffect, useState } from 'react'
import { blocksKitContent as copy } from '../../data/blocks-kit'
import { BK } from '../blocks-theme/blocks-theme-styles'
import {
  type CountdownMode,
  cutoffAt,
  deadlineAt,
  SAMPLE_LEFT,
  shortTime,
  type TimeLeft,
  timeLeft,
} from './countdown-time'

export type KitCountdownProps = {
  id?: string | undefined
  mode: CountdownMode
  /** A date and time (ISO, `2026-12-31T18:00+05:30`), for `deadline`. */
  deadline: string
  /** Today's cut-off hour (0 to 23) in the store's time zone, for `daily`. */
  cutoffHour: number
  /** Shown while it runs; `{time}` becomes the time left. */
  before: string
  /** Shown once it has passed (blank hides the block). */
  after: string
  look: 'text' | 'boxes'
  /** In the theme editor: always drawn, with a sample time when the real one has none. */
  editing?: boolean | undefined
}

const target = (p: Pick<KitCountdownProps, 'mode' | 'deadline' | 'cutoffHour'>, now: number) =>
  p.mode === 'daily' ? cutoffAt(now, p.cutoffHour) : deadlineAt(p.deadline)

/** A countdown to a date or to today's cut-off, ticking every second once the page is live. */
export default function KitCountdown({
  id,
  mode,
  deadline,
  cutoffHour,
  before,
  after,
  look,
  editing,
}: KitCountdownProps) {
  // Hooks
  // Null until the browser runs it: the server and the first paint show a placeholder, as the
  // theme does, so the markup never differs between the two.
  const [left, setLeft] = useState<TimeLeft | null | 'pending'>('pending')

  useEffect(() => {
    const when = { mode, deadline, cutoffHour }
    const tick = () => setLeft(timeLeft(Date.now(), target(when, Date.now())))
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [mode, deadline, cutoffHour])

  // Early returns
  if (left === null && !after && !editing) return null

  // Render logic
  // The editor always shows the running look: the real time, or a sample once it has passed.
  const shown = editing && (left === null || left === 'pending') ? SAMPLE_LEFT : left
  const units = copy.countdown.units
  const time =
    shown === 'pending' ? copy.countdown.placeholder : shown ? shortTime(shown, units) : ''
  const boxes =
    look === 'boxes' && shown !== null && shown !== 'pending'
      ? ([
          [shown.days, units.d],
          [shown.hours, units.h],
          [shown.minutes, units.m],
          [shown.seconds, units.s],
        ] as const)
      : null

  return (
    <span data-block-id={id} className={`${BK.body} inline-flex items-center gap-2`}>
      {shown === null ? (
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
