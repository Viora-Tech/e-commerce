import type { CSSProperties } from 'react'
import { asSlot, cx } from '../../slot-types'
import { FADED_ENDS, SOFT_EDGES } from './brand-styles'
import KitMarqueeMotion from './kit-marquee-motion'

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
  /** The row fades and blurs into both sides. */
  softEdges?: boolean | undefined
  /** A short plain fade at both ends; the first block starts a gap in. */
  fadedEnds?: boolean | undefined
  /** Scrolling the page speeds it up, or turns it round; off screen it waits. */
  followScroll?: boolean | undefined
  /** A small star between the blocks, which then keep to one line. */
  separator?: 'none' | 'star' | undefined
  editing?: boolean | undefined
}

// The keyframes are the Magic UI Marquee's (`styles/effects.css`, credited there).
const COPY = 'flex shrink-0 items-center gap-(--kit-gap) pr-(--kit-gap)'
const COPY_IN = 'flex shrink-0 items-center gap-(--kit-gap) pl-(--kit-gap)'
const STAR = {
  page: "whitespace-nowrap [&>*>*]:flex [&>*>*]:items-center [&>*>*]:after:ml-(--kit-gap) [&>*>*]:after:text-[0.625rem] [&>*>*]:after:opacity-50 [&>*>*]:after:content-['✦'/'']",
  /** In the editor the blocks sit straight in the row. */
  editor:
    "whitespace-nowrap [&>*]:flex [&>*]:items-center [&>*]:after:ml-(--kit-gap) [&>*]:after:text-[0.625rem] [&>*]:after:opacity-50 [&>*]:after:content-['✦'/'']",
}
const MOVING = 'animate-[marquee_var(--kit-duration)_linear_infinite] motion-reduce:animate-none'

/**
 * A marquee group: its blocks in a row that scrolls past on a loop (logos, announcements,
 * reviews). In the editor and under reduced motion it stands still and is drawn once:
 * the editor shows the same cut-off row, and scrolls it to a block picked in Layers.
 */
export default function KitMarquee({
  id,
  content,
  speed,
  reverse,
  pauseOnHover,
  gap,
  softEdges,
  fadedEnds,
  followScroll,
  separator,
  editing,
}: KitMarqueeProps) {
  // Render logic
  const Content = asSlot(content)
  const style = {
    '--kit-duration': `${Math.max(4, Math.min(240, Number(speed) || 40))}s`,
    '--kit-gap': `${Math.max(0, Math.min(96, Number(gap) || 0)) / 16}rem`,
    // The keyframes add `--gap`; each copy's own end padding already is the gap. Unset, the whole
    // transform is invalid and the row stands still.
    '--gap': '0rem',
  } as CSSProperties
  const copy = fadedEnds ? COPY_IN : COPY
  const star = separator === 'star' && STAR.page
  const motion = cx(
    MOVING,
    reverse && '[animation-direction:reverse]',
    pauseOnHover && 'group-hover:[animation-play-state:paused]',
    followScroll && 'group-data-away:[animation-play-state:paused]',
    softEdges && SOFT_EDGES.still,
  )

  // One element in both copies: the page's data then describes the row once.
  const row = <Content className="contents" />

  return editing ? (
    <div
      data-block-id={id}
      data-kit-row=""
      className={cx(
        'flex overflow-x-auto [scrollbar-width:none]',
        softEdges && SOFT_EDGES.root,
        fadedEnds && FADED_ENDS,
      )}
      style={style}
    >
      <Content
        className={cx(copy, 'min-w-full', separator === 'star' && STAR.editor)}
        minEmptyHeight={64}
      />
    </div>
  ) : (
    <div
      data-block-id={id}
      className={cx(
        'group flex overflow-hidden',
        softEdges && SOFT_EDGES.root,
        fadedEnds && FADED_ENDS,
        // Standing still, the rest of the row is reached by scrolling it.
        followScroll && !softEdges && 'motion-reduce:overflow-x-auto',
      )}
      style={style}
    >
      {followScroll ? <KitMarqueeMotion /> : null}
      <div className={cx(copy, star, motion)}>{row}</div>
      <div aria-hidden inert className={cx(copy, star, motion, 'motion-reduce:hidden')}>
        {row}
      </div>
    </div>
  )
}
