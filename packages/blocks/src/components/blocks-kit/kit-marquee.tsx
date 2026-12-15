import type { CSSProperties } from 'react'
import { asSlot, cx } from '../../slot-types'

export type KitMarqueeProps = {
  id?: string | undefined
  /** The blocks that scroll past (drawn twice for a seamless loop). */
  content: unknown
  /** Seconds one pass takes. */
  speed: number
  reverse: boolean
  pauseOnHover: boolean
  /** Space between blocks, in px. */
  gap: number
  editing?: boolean | undefined
}

// The keyframes are the Magic UI Marquee's (`styles/effects.css`, credited there).
const COPY = 'flex shrink-0 items-center gap-(--kit-gap) pr-(--kit-gap)'
const MOVING = 'animate-[marquee_var(--kit-duration)_linear_infinite] motion-reduce:animate-none'

/**
 * A marquee group: its blocks in a row that scrolls past on a loop (logos, announcements,
 * reviews). In the editor and under reduced motion it stands still and is drawn once.
 */
export default function KitMarquee({
  id,
  content,
  speed,
  reverse,
  pauseOnHover,
  gap,
  editing,
}: KitMarqueeProps) {
  // Render logic
  const Content = asSlot(content)
  const style = {
    '--kit-duration': `${Math.max(4, Math.min(240, Number(speed) || 40))}s`,
    '--kit-gap': `${Math.max(0, Math.min(96, Number(gap) || 0)) / 16}rem`,
  } as CSSProperties
  const motion = cx(
    MOVING,
    reverse && '[animation-direction:reverse]',
    pauseOnHover && 'group-hover:[animation-play-state:paused]',
  )

  return editing ? (
    <div data-block-id={id} style={style}>
      <Content className={cx(COPY, 'flex-wrap')} minEmptyHeight={64} />
    </div>
  ) : (
    <div data-block-id={id} className="group flex overflow-hidden" style={style}>
      <div className={cx(COPY, motion)}>
        <Content className="contents" />
      </div>
      <div aria-hidden inert className={cx(COPY, motion, 'motion-reduce:hidden')}>
        <Content className="contents" />
      </div>
    </div>
  )
}
