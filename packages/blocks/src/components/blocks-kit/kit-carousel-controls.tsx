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

/** Arrows, dots and autoplay for a `KitCarousel` (it pauses on hover, focus and reduced motion). */
export default function KitCarouselControls({
  autoplay,
  intervalSeconds,
  arrows,
  dots,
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

  return (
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
      {dots && many ? (
        <div className="mt-4 flex justify-center gap-2">
          {Array.from({ length: state.count }, (_, i) => (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: one dot per page, in order.
              key={i}
              type="button"
              aria-label={copy.carousel.goTo.replace('{n}', String(i + 1))}
              aria-current={i === state.at || undefined}
              onClick={() => handleGo(i)}
              className={`h-2 cursor-pointer rounded-full border-0! p-0 transition-all ${i === state.at ? 'w-6 bg-(--foreground)!' : 'w-2 bg-(--border)!'} ${BK.focus}`}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}
