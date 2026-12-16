import type { CSSProperties } from 'react'
import { asSlot } from '../../slot-types'
import { FILM_CONTROLS } from './film-styles'
import KitCarouselControls from './kit-carousel-controls'
import KitFilmControls from './kit-film-controls'
import KitLater from './kit-later'
import type { LaterLoader } from './later'
import { laterFrom } from './later-slot'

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
  /**
   * Arrows over the slides' edges, in one row with the dots under them, or `film`: everything over
   * a full picture, the dots as bars that fill while each slide plays.
   */
  controls?: 'over' | 'below' | 'film' | undefined
  /** Film: slides fill the screen below the header. */
  screen?: boolean | undefined
  /**
   * Square arrows in a corner: the bottom right on film (and round corners below), the bottom left
   * in the row under the slides.
   */
  corner?: boolean | undefined
  /** Film: the words on the button that scrolls past the carousel; empty for none. */
  scrollCue?: string | undefined
  /** The storefront's loader: slides out of view that hold products come later (`./later.ts`). */
  load?: LaterLoader | undefined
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

// As tall as the screen less what sits above (measured by the controls once the page runs).
const FILM_SCREEN = '[&>*]:min-h-[calc(100svh-var(--film-above,9rem))]!'
/** The same with the arrows in the corner: starting under a floating header, full height on a phone. */
const FILM_SCREEN_CORNER =
  '[&>*]:min-h-[calc(100svh-3rem)]! md:[&>*]:min-h-[calc(100svh-var(--film-above,2.75rem))]!'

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
  screen = false,
  corner,
  scrollCue = '',
  load,
  editing,
}: KitCarouselProps) {
  // Render logic
  const film = controls === 'film'
  const cornered = film && corner === true
  const fill = cornered ? FILM_SCREEN_CORNER : FILM_SCREEN
  // Film slides start and stop their own clips, so all of them are in the page.
  const later = film ? undefined : load
  const Content = asSlot(content)
  const style = {
    '--kit-per': clamp(perView, 1, 6, 1),
    '--kit-per-phone': clamp(perViewPhone, 1, 3, 1),
    '--kit-gap': `${clamp(gap, 0, 96, 16) / 16}rem`,
  } as CSSProperties

  const inView = Math.max(clamp(perView, 1, 6, 1), clamp(perViewPhone, 1, 3, 1))
  const parts = (
    <>
      <Content
        className={film && screen ? `${TRACK} ${fill}` : TRACK}
        minEmptyHeight={96}
        {...(later ? { later: laterFrom(inView) } : {})}
      />
      {film ? (
        <KitFilmControls
          autoplay={autoplay && !editing}
          intervalSeconds={clamp(interval, 2, 30, 6)}
          arrows={arrows}
          corner={cornered}
          dots={dots}
          scrollCue={scrollCue}
          screen={screen}
          solo={!editing}
        />
      ) : (
        <KitCarouselControls
          autoplay={autoplay && !editing}
          intervalSeconds={clamp(interval, 2, 30, 6)}
          arrows={arrows}
          dots={dots}
          below={controls === 'below'}
          corner={corner === true}
          solo={controls === 'below' && !editing && perView === 1 && perViewPhone === 1}
        />
      )}
    </>
  )

  return (
    <div
      data-block-id={id}
      data-kit-carousel=""
      {...(cornered ? { 'data-film-corner': '' } : {})}
      className={cornered ? `relative ${FILM_CONTROLS.cornerBox}` : 'relative'}
      style={style}
    >
      {later ? <KitLater load={later}>{parts}</KitLater> : parts}
    </div>
  )
}
