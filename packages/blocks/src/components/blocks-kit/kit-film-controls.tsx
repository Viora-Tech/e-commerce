'use client'

import { useEffect, useRef, useState } from 'react'
import { blocksKitContent as copy } from '../../data/blocks-kit'
import { useReducedMotion } from '../../use-reduced-motion'
import Icon from '../icon'
import { FILM_CONTROLS } from './film-styles'

type KitFilmControlsProps = {
  autoplay: boolean
  intervalSeconds: number
  arrows: boolean
  /** The arrows side by side in the corner, square, rather than round at the sides. */
  corner?: boolean | undefined
  dots: boolean
  /** A button under the bars that moves the page past the carousel; empty for none. */
  scrollCue: string
  /** Slides fill the screen under whatever sits above the carousel. */
  screen: boolean
  /** Only the slide on screen answers the keyboard (off in the editor, where all are edited). */
  solo: boolean
}

const boxOf = (el: HTMLElement | null) => el?.closest<HTMLElement>('[data-kit-carousel]') ?? null
const trackOf = (el: HTMLElement | null) =>
  (boxOf(el)?.firstElementChild as HTMLElement | null) ?? null

/**
 * Controls over a carousel of films: arrows at the sides or in the corner, one bar per slide that fills while
 * the slide plays and then moves on, and a Scroll button. A slide whose clip plays to its end
 * (`data-to-end`) stays for as long as the clip, its bar following it. Waits while the pointer or the keyboard
 * is on the carousel, or while it is off the screen; with reduced motion it never moves by itself.
 */
export default function KitFilmControls({
  autoplay,
  intervalSeconds,
  arrows,
  corner = false,
  dots,
  scrollCue,
  screen,
  solo,
}: KitFilmControlsProps) {
  // Hooks
  const reduce = useReducedMotion()
  const ref = useRef<HTMLDivElement>(null)
  const fill = useRef<HTMLSpanElement>(null)
  const [state, setState] = useState({ count: 1, at: 0 })

  useEffect(() => {
    const track = trackOf(ref.current)
    if (!track) return
    const read = () => {
      const count = track.children.length
      const at = Math.min(count - 1, Math.round(track.scrollLeft / (track.clientWidth || 1)))
      setState((s) => (s.count === count && s.at === at ? s : { count, at }))
    }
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
      slide.toggleAttribute('data-off', i !== state.at)
    })
  }, [solo, state.at])

  useEffect(() => {
    const box = boxOf(ref.current)
    if (!box || !screen) return
    // What sits above the carousel, at most half a screen of it.
    const measure = () => {
      const top = box.getBoundingClientRect().top + window.scrollY
      const above = Math.ceil(Math.min(Math.max(top, 0), window.innerHeight / 2))
      box.style.setProperty('--film-above', `${above / 16}rem`)
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(document.body)
    window.addEventListener('resize', measure)
    return () => {
      watch.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [screen])

  useEffect(() => {
    const box = boxOf(ref.current)
    if (!box || reduce || !window.matchMedia('(pointer: fine)').matches) return
    const drift = (x: number, y: number) => {
      box.style.setProperty('--film-x', x.toFixed(3))
      box.style.setProperty('--film-y', y.toFixed(3))
    }
    const move = (e: PointerEvent) => {
      const r = box.getBoundingClientRect()
      drift(((e.clientX - r.left) / r.width - 0.5) * 2, ((e.clientY - r.top) / r.height - 0.5) * 2)
    }
    const rest = () => drift(0, 0)
    box.addEventListener('pointermove', move)
    box.addEventListener('pointerleave', rest)
    return () => {
      box.removeEventListener('pointermove', move)
      box.removeEventListener('pointerleave', rest)
    }
  }, [reduce])

  useEffect(() => {
    const box = boxOf(ref.current)
    const track = trackOf(ref.current)
    if (!box || !track || !autoplay || reduce || state.count < 2) return
    // The bar is the clock: when it is full the next slide comes on.
    const clock = (fill.current ?? box).animate(
      fill.current ? [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }] : [],
      { duration: intervalSeconds * 1000, fill: 'forwards' },
    )
    clock.onfinish = () =>
      track.scrollTo({ left: ((state.at + 1) % state.count) * track.clientWidth })
    // A clip that plays to its end is the clock instead, once the browser knows its length.
    const clip = track.children[state.at]?.querySelector<HTMLVideoElement>('video[data-to-end]')
    const follow = () => {
      if (!clip || !Number.isFinite(clip.duration) || clock.playState === 'finished') return
      const length = clip.duration * 1000
      if (clock.effect?.getTiming().duration !== length)
        clock.effect?.updateTiming({ duration: length })
      if (Math.abs(Number(clock.currentTime) - clip.currentTime * 1000) > 200)
        clock.currentTime = clip.currentTime * 1000
    }
    clip?.addEventListener('timeupdate', follow)
    const held = { pointer: false, focus: false, away: false }
    const hold = (key: keyof typeof held, on: boolean) => {
      held[key] = on
      if (clock.playState === 'finished') return
      if (held.pointer || held.focus || held.away) clock.pause()
      else clock.play()
    }
    const enter = () => hold('pointer', true)
    const leave = () => hold('pointer', false)
    const focusIn = () => hold('focus', true)
    const focusOut = () => hold('focus', false)
    const watch = new IntersectionObserver(([seen]) => hold('away', !seen?.isIntersecting))
    if (box.matches(':hover')) enter()
    watch.observe(box)
    box.addEventListener('pointerenter', enter)
    box.addEventListener('pointerleave', leave)
    box.addEventListener('focusin', focusIn)
    box.addEventListener('focusout', focusOut)
    return () => {
      clock.cancel()
      clip?.removeEventListener('timeupdate', follow)
      watch.disconnect()
      box.removeEventListener('pointerenter', enter)
      box.removeEventListener('pointerleave', leave)
      box.removeEventListener('focusin', focusIn)
      box.removeEventListener('focusout', focusOut)
    }
  }, [autoplay, reduce, intervalSeconds, state.at, state.count])

  // Event handlers
  const handleGo = (slide: number) => {
    const track = trackOf(ref.current)
    if (track) track.scrollTo({ left: ((slide + state.count) % state.count) * track.clientWidth })
  }
  const handleScrollPast = () => {
    const box = boxOf(ref.current)
    if (!box) return
    window.scrollTo({
      top: box.getBoundingClientRect().bottom + window.scrollY,
      behavior: reduce ? 'auto' : 'smooth',
    })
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
            className={
              corner
                ? `${FILM_CONTROLS.cornerArrow} ${FILM_CONTROLS.cornerPrevious}`
                : `left-4 ${FILM_CONTROLS.arrow}`
            }
          >
            <span className="inline-flex rotate-180">
              <Icon name="arrow" size={16} />
            </span>
          </button>
          <button
            type="button"
            aria-label={copy.carousel.next}
            onClick={() => handleGo(state.at + 1)}
            className={
              corner
                ? `${FILM_CONTROLS.cornerArrow} ${FILM_CONTROLS.cornerNext}`
                : `right-4 ${FILM_CONTROLS.arrow}`
            }
          >
            <Icon name="arrow" size={16} />
          </button>
        </>
      ) : null}
      {dots && many ? (
        <div
          className={`${FILM_CONTROLS.bars} ${corner ? FILM_CONTROLS.cornerBars : scrollCue ? 'bottom-20' : 'bottom-4'}`}
        >
          {Array.from({ length: state.count }, (_, i) => (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: one bar per slide, in order.
              key={i}
              type="button"
              aria-label={copy.carousel.goTo.replace('{n}', String(i + 1))}
              aria-current={i === state.at || undefined}
              onClick={() => handleGo(i)}
              className={`${FILM_CONTROLS.bar} ${i === state.at ? FILM_CONTROLS.barOn : FILM_CONTROLS.barOff}`}
            >
              {i === state.at ? <span ref={fill} className={FILM_CONTROLS.barFill} /> : null}
            </button>
          ))}
        </div>
      ) : null}
      {scrollCue ? (
        <button type="button" onClick={handleScrollPast} className={FILM_CONTROLS.cue}>
          {scrollCue}
          <span className={FILM_CONTROLS.cueArrow}>
            <Icon name="arrow-down" size={16} />
          </span>
        </button>
      ) : null}
    </div>
  )
}
