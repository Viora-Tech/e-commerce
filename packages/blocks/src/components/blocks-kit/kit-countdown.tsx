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
  /**
   * `strip`: one small line, bold in the text colour while it runs and soft (muted, medium) once
   * it has passed, the way a shipping strip shows its cut-off. `tiles`: bigger boxes with a word
   * under each number, the way a release page counts down.
   */
  look: 'text' | 'boxes' | 'tiles' | 'strip'
  /** In the theme editor: always drawn, with a sample time when the real one has none. */
  editing?: boolean | undefined
}

/** The strip look: 14 px, bold while it runs, soft once passed (`data-state` on the root). */
const STRIP =
  'text-sm leading-relaxed font-semibold data-[state=after]:font-medium data-[state=after]:text-(--muted-foreground)'

/** The two boxed looks: the row, one box, its number and its unit. */
const BOXES = {
  boxes: {
    row: 'gap-2',
    box: 'px-2 py-1',
    number: 'font-(family-name:--font-heading) text-xl',
    unit: 'text-(--muted-foreground) text-xs',
    units: copy.countdown.units,
  },
  tiles: {
    row: 'gap-3',
    box: 'gap-1 p-2',
    number: 'font-(family-name:--font-heading) font-medium text-2xl leading-normal',
    unit: 'text-(--muted-foreground) text-xs leading-normal tracking-[0.06em] uppercase',
    units: copy.countdown.words,
  },
} as const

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
  const boxed = look === 'boxes' || look === 'tiles' ? BOXES[look] : null
  const boxes =
    boxed && shown !== null && shown !== 'pending'
      ? ([
          [shown.days, boxed.units.d],
          [shown.hours, boxed.units.h],
          [shown.minutes, boxed.units.m],
          [shown.seconds, boxed.units.s],
        ] as const)
      : null

  return (
    <span
      data-block-id={id}
      data-state={shown === null ? 'after' : 'before'}
      className={`${BK.body} inline-flex items-center ${boxed?.row ?? 'gap-2'} ${look === 'strip' ? STRIP : ''}`}
    >
      {shown === null ? (
        after
      ) : boxed && boxes ? (
        boxes.map(([n, unit]) => (
          <span
            key={unit}
            className={`inline-flex min-w-12 flex-col items-center rounded-(--radius) border-(length:--border-width) border-(--border) ${boxed.box} tabular-nums`}
          >
            <span className={boxed.number}>{String(n).padStart(2, '0')}</span>
            <span className={boxed.unit}>{unit}</span>
          </span>
        ))
      ) : (
        <span className="tabular-nums">{before.replace('{time}', time)}</span>
      )}
    </span>
  )
}
