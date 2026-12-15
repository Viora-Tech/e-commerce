import type { CSSProperties } from 'react'
import { asSlot } from '../../slot-types'
import KitCarouselControls from './kit-carousel-controls'

export type KitCarouselProps = {
  id?: string | undefined
  /** The slides: every block or group in the slot is one slide. */
  content: unknown
  /** Slides in view on a desktop and on a phone. */
  perView: number
  perViewPhone: number
  /** Space between slides, in px. */
  gap: number
  autoplay: boolean
  /** Seconds per slide while playing. */
  interval: number
  arrows: boolean
  dots: boolean
  /** Arrows over the slides' edges, or in one row with the dots under them. */
  controls?: 'over' | 'below' | undefined
  editing?: boolean | undefined
}

const clamp = (n: unknown, min: number, max: number, fallback: number) =>
  typeof n === 'number' && Number.isFinite(n)
    ? Math.min(max, Math.max(min, Math.round(n)))
    : fallback

// One slide's width: the track less the gaps between the slides in view, shared out.
const TRACK = [
  'flex snap-x snap-mandatory overflow-x-auto scroll-smooth gap-(--kit-gap) [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
  '[&>*]:shrink-0 [&>*]:snap-start',
  '[&>*]:basis-[calc((100%-(var(--kit-per-phone)-1)*var(--kit-gap))/var(--kit-per-phone))]',
  'md:[&>*]:basis-[calc((100%-(var(--kit-per)-1)*var(--kit-gap))/var(--kit-per))]',
].join(' ')

/**
 * A carousel group: its blocks and groups side by side on a snapping track that a finger or a
 * trackpad swipes; arrows, dots and autoplay come from a small client part. Without script the
 * track still scrolls.
 */
export default function KitCarousel({
  id,
  content,
  perView,
  perViewPhone,
  gap,
  autoplay,
  interval,
  arrows,
  dots,
  controls = 'over',
  editing,
}: KitCarouselProps) {
  // Render logic
  const Content = asSlot(content)
  const style = {
    '--kit-per': clamp(perView, 1, 6, 1),
    '--kit-per-phone': clamp(perViewPhone, 1, 3, 1),
    '--kit-gap': `${clamp(gap, 0, 96, 16) / 16}rem`,
  } as CSSProperties

  return (
    <div data-block-id={id} data-kit-carousel="" className="relative" style={style}>
      <Content className={TRACK} minEmptyHeight={96} />
      <KitCarouselControls
        autoplay={autoplay && !editing}
        intervalSeconds={clamp(interval, 2, 30, 6)}
        arrows={arrows}
        dots={dots}
        below={controls === 'below'}
        solo={controls === 'below' && !editing && perView === 1 && perViewPhone === 1}
      />
    </div>
  )
}
