'use client'

import { useEffect, useRef, useState } from 'react'
import { blocksKitContent as copy } from '../../data/blocks-kit'
import { useReducedMotion } from '../../use-reduced-motion'
import { BK } from '../blocks-theme/blocks-theme-styles'
import Icon from '../icon'

export type KitCarouselControlsProps = {
  autoplay: boolean
  intervalSeconds: number
  arrows: boolean
  dots: boolean
  /** One row under the slides: arrow, dots, arrow. */
  below?: boolean | undefined
  /** That row at the left, with square arrows. */
  corner?: boolean | undefined
  /** One slide at a time: the others are out of reach of the keyboard and screen readers. */
  solo?: boolean | undefined
}

/** The carousel's track: the first element of the `data-kit-carousel` box. */
const trackOf = (el: HTMLElement | null) =>
  (el?.closest('[data-kit-carousel]')?.firstElementChild as HTMLElement | null) ?? null

/** Pages of the track (one page = one view's width) and the one in view now. */
function pages(track: HTMLElement): { count: number; at: number } {
  const view = track.clientWidth || 1
  const count = Math.max(1, Math.round(track.scrollWidth / view))
  return { count, at: Math.min(count - 1, Math.round(track.scrollLeft / view)) }
}

const ROUND = `flex size-10 cursor-pointer items-center justify-center rounded-full border-(length:--border-width) border-(--border)! bg-(--background)! text-(--foreground)! shadow-sm ${BK.focus}`

const OVER = { dot: 'w-2 bg-(--border)!', dotOn: 'w-6 bg-(--foreground)!' }
/** The row under the slides: outlined arrows either side of dots, the current one an accent bar. */
const BELOW = {
  row: 'mt-8 flex items-center justify-center gap-4',
  arrow:
    'inline-flex size-10 cursor-pointer items-center justify-center rounded-full! border! border-solid! border-(--border)! bg-transparent! p-0! text-(--foreground)! transition-colors hover:border-(--foreground)! hover:bg-(--foreground)! hover:text-(--background)!',
  cornerRow: 'flex items-center pt-9 gap-4',
  cornerArrow:
    'inline-flex size-11 cursor-pointer items-center justify-center rounded-(--radius)! border! border-solid! border-[color-mix(in_srgb,var(--foreground)_15%,transparent)]! bg-transparent! p-0! text-(--foreground)! transition-colors hover:border-(--foreground)! hover:bg-(--foreground)! hover:text-(--background)!',
  dot: 'w-2 bg-[color-mix(in_srgb,var(--foreground)_22%,transparent)]!',
  dotOn: 'w-[1.375rem] bg-(--primary)!',
}

/** Arrows, dots and autoplay for a `KitCarousel` (it pauses on hover, focus and reduced motion). */
export default function KitCarouselControls({
  autoplay,
  intervalSeconds,
  arrows,
  dots,
  below = false,
  corner = false,
  solo = false,
}: KitCarouselControlsProps) {
  // Hooks
  const reduce = useReducedMotion()
  const [state, setState] = useState({ count: 1, at: 0 })
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const track = trackOf(ref.current)
    if (!track) return
    const read = () => setState(pages(track))
    read()
    track.addEventListener('scroll', read, { passive: true })
    window.addEventListener('resize', read)
    return () => {
      track.removeEventListener('scroll', read)
      window.removeEventListener('resize', read)
    }
  }, [])

  useEffect(() => {
    const track = trackOf(ref.current)
    if (!track || !solo) return
    Array.from(track.children).forEach((slide, i) => {
      ;(slide as HTMLElement).inert = i !== state.at
    })
  }, [solo, state.at])

  useEffect(() => {
    const track = trackOf(ref.current)
    const box = track?.parentElement
    if (!track || !box || !autoplay || reduce) return
    let paused = false
    const pause = () => {
      paused = true
    }
    const play = () => {
      paused = false
    }
    box.addEventListener('pointerenter', pause)
    box.addEventListener('pointerleave', play)
    box.addEventListener('focusin', pause)
    box.addEventListener('focusout', play)
    const timer = window.setInterval(() => {
      if (paused || document.hidden) return
      const { count, at } = pages(track)
      track.scrollTo({ left: ((at + 1) % count) * track.clientWidth })
    }, intervalSeconds * 1000)
    return () => {
      window.clearInterval(timer)
      box.removeEventListener('pointerenter', pause)
      box.removeEventListener('pointerleave', play)
      box.removeEventListener('focusin', pause)
      box.removeEventListener('focusout', play)
    }
  }, [autoplay, intervalSeconds, reduce])

  // Event handlers
  const handleGo = (page: number) => {
    const track = trackOf(ref.current)
    if (!track) return
    const { count } = pages(track)
    track.scrollTo({ left: ((page + count) % count) * track.clientWidth })
  }

  // Render logic
  const many = state.count > 1
  const look = below ? BELOW : OVER
  const arrow = `${corner ? BELOW.cornerArrow : BELOW.arrow} ${BK.focus}`
  const dotRow = Array.from({ length: state.count }, (_, i) => (
    <button
      // biome-ignore lint/suspicious/noArrayIndexKey: one dot per page, in order.
      key={i}
      type="button"
      aria-label={copy.carousel.goTo.replace('{n}', String(i + 1))}
      aria-current={i === state.at || undefined}
      onClick={() => handleGo(i)}
      className={`h-2 cursor-pointer rounded-full border-0! p-0 transition-all ${i === state.at ? look.dotOn : look.dot} ${BK.focus}`}
    />
  ))

  return below ? (
    <div ref={ref} className={many ? (corner ? BELOW.cornerRow : BELOW.row) : 'hidden'}>
      {arrows ? (
        <button
          type="button"
          aria-label={copy.carousel.previous}
          onClick={() => handleGo(state.at - 1)}
          className={arrow}
        >
          <span className="inline-flex rotate-180">
            <Icon name="arrow" size={16} />
          </span>
        </button>
      ) : null}
      {dots ? <div className="flex items-center gap-2">{dotRow}</div> : null}
      {arrows ? (
        <button
          type="button"
          aria-label={copy.carousel.next}
          onClick={() => handleGo(state.at + 1)}
          className={arrow}
        >
          <Icon name="arrow" size={16} />
        </button>
      ) : null}
    </div>
  ) : (
    <div ref={ref} className="contents">
      {arrows && many ? (
        <>
          <button
            type="button"
            aria-label={copy.carousel.previous}
            onClick={() => handleGo(state.at - 1)}
            className={`absolute top-1/2 left-2 -translate-y-1/2 ${ROUND}`}
          >
            <span className="rotate-180">
              <Icon name="arrow-right" size={18} />
            </span>
          </button>
          <button
            type="button"
            aria-label={copy.carousel.next}
            onClick={() => handleGo(state.at + 1)}
            className={`absolute top-1/2 right-2 -translate-y-1/2 ${ROUND}`}
          >
            <Icon name="arrow-right" size={18} />
          </button>
        </>
      ) : null}
      {dots && many ? <div className="mt-4 flex justify-center gap-2">{dotRow}</div> : null}
    </div>
  )
}
