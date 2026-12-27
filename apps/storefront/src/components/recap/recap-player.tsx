'use client'

import { type MouseEvent, type PointerEvent, useEffect, useRef, useState } from 'react'
import { RECAP_SLANT_KEY_DARK, RECAP_SLANT_KEY_LIGHT } from '@/lib/recap-classes'
import { recapCopy } from '@/lib/recap-copy'
import type { RecapView } from '@/lib/recap-view'
import RecapShareSheet from './recap-share-sheet'
import RecapSlide from './recap-slide'

type RecapPlayerProps = { view: RecapView; locale: string | null }

/** How long a slide stays before the next one, unless paused. */
const SLIDE_MS = 6500
/** A swipe shorter than this is a tap. */
const SWIPE_PX = 40

/**
 * The recap story player. Phone: tap the right side for next, the left for back, swipe, press
 * and hold to pause; a bar per slide fills while it plays. Computer (1440 layout): ← → move,
 * Space pauses, a click anywhere goes on. Buttons inside a slide marked `data-recap-stay` keep
 * their own click; `data-recap-share` opens the share sheet; `data-recap-next` goes on.
 */
export default function RecapPlayer({ view, locale }: RecapPlayerProps) {
  // Hooks
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [held, setHeld] = useState(false)
  const [sharing, setSharing] = useState(false)
  const start = useRef<{ x: number; y: number; at: number } | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (sharing) {
        if (e.key === 'Escape') setSharing(false)
        return
      }
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(view.story.slides.length - 1, i + 1))
      else if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1))
      else if (e.key === ' ') setPaused((p) => !p)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sharing, view.story.slides.length])

  // Helpers
  const go = (step: number) =>
    setIndex((i) => Math.min(view.story.slides.length - 1, Math.max(0, i + step)))

  // Event handlers
  const handlePointerDown = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest('[data-recap-stay],[data-recap-share],a,button')) return
    start.current = { x: e.clientX, y: e.clientY, at: Date.now() }
    setHeld(true)
  }
  const handlePointerUp = (e: PointerEvent) => {
    setHeld(false)
    const s = start.current
    start.current = null
    if (!s) return
    const dx = e.clientX - s.x
    if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(e.clientY - s.y))
      return go(dx < 0 ? 1 : -1)
    if (Date.now() - s.at > 500) return
    const wide = window.matchMedia('(min-width: 64rem)').matches
    go(!wide && e.clientX < window.innerWidth / 3 ? -1 : 1)
  }
  const handleClick = (e: MouseEvent) => {
    const el = e.target as HTMLElement
    if (el.closest('[data-recap-share]')) setSharing(true)
    else if (el.closest('[data-recap-next]')) go(1)
  }

  // Render logic
  const copy = recapCopy(locale)
  const slides = view.story.slides
  const total = slides.length
  const last = index === total - 1
  const slide = slides[index]
  const stopped = paused || held || sharing || last
  return (
    <main
      className="relative h-dvh w-full select-none overflow-hidden bg-recap-ink"
      aria-roledescription="carousel"
      aria-label={copy.pageTitle(view.storeName, view.story.year)}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: taps and swipes; the keyboard moves with ← → and Space on the window, and the buttons are real buttons. */}
      <div
        className="h-full w-full touch-pan-y"
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => setHeld(false)}
        onClick={handleClick}
        role="presentation"
      >
        <div key={index} className="h-full w-full" aria-live="polite">
          {slide ? <RecapSlide slide={slide} view={view} copy={copy} total={total} /> : null}
        </div>
      </div>

      <header className="pointer-events-none absolute inset-x-0 top-0 z-20 mx-auto max-w-[90rem] px-4 pt-[max(0.875rem,env(safe-area-inset-top))] lg:px-[5rem] lg:pt-6">
        <div
          className="flex gap-1"
          role="progressbar"
          aria-valuemin={1}
          aria-valuemax={total}
          aria-valuenow={index + 1}
          aria-label={copy.chrome.progress(index + 1, total)}
        >
          {slides.map((s, i) => (
            <div
              key={s.id}
              className="h-[0.1875rem] flex-1 overflow-hidden rounded-[0.125rem] bg-white/25"
            >
              <div
                className={`h-full origin-left bg-white ${i < index || (i === index && last) ? '' : i === index ? 'motion-safe:animate-recap-fill' : 'scale-x-0'}`}
                style={
                  i === index && !last
                    ? {
                        animationDuration: `${SLIDE_MS}ms`,
                        animationPlayState: stopped ? 'paused' : 'running',
                      }
                    : undefined
                }
                onAnimationEnd={i === index && !last ? () => go(1) : undefined}
              />
            </div>
          ))}
        </div>
        <div className="mt-2 flex items-center justify-between gap-3">
          <a
            href="/"
            className="pointer-events-auto flex min-h-11 items-center no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-recap-cyan"
            aria-label={view.storeName}
          >
            {view.logoUrl ? (
              // biome-ignore lint/performance/noImgElement: a merchant logo of unknown size from the media library.
              <img
                src={view.logoUrl}
                alt={view.storeName}
                className="h-6 w-auto max-w-[8rem] object-contain object-left lg:h-7"
              />
            ) : (
              <span className="font-recap-display text-[1.125rem] font-black italic uppercase text-recap-text">
                {view.storeName}
              </span>
            )}
          </a>
          <div className="pointer-events-auto flex items-center">
            <button
              type="button"
              onClick={() => setSharing(true)}
              className="flex min-h-11 items-center px-2 font-recap-label text-[0.75rem] font-bold uppercase tracking-[0.1em] text-recap-text touch-manipulation focus-visible:outline-2 focus-visible:outline-recap-cyan"
            >
              {copy.chrome.share}
            </button>
            <a
              href="/"
              aria-label={copy.chrome.close}
              className="grid size-11 place-items-center text-[0.875rem] text-recap-text no-underline focus-visible:outline-2 focus-visible:outline-recap-cyan"
            >
              ✕
            </a>
          </div>
        </div>
      </header>

      <footer className="pointer-events-none absolute inset-x-0 bottom-0 z-20 mx-auto hidden max-w-[90rem] items-center gap-5 px-[5rem] pb-10 lg:flex">
        <span className="pointer-events-auto flex items-center gap-3">
          <button
            type="button"
            onClick={() => go(-1)}
            aria-label={copy.chrome.back}
            className={RECAP_SLANT_KEY_DARK}
            disabled={index === 0}
          >
            <span aria-hidden>←</span>
          </button>
          <button
            type="button"
            onClick={() => go(1)}
            aria-label={copy.chrome.next}
            className={RECAP_SLANT_KEY_LIGHT}
            disabled={last}
          >
            <span aria-hidden>→</span>
          </button>
        </span>
        <span className="font-recap-label text-[0.75rem] font-semibold tracking-[0.06em] text-recap-muted">
          {copy.chrome.keysHint}
        </span>
        <span className="font-recap-label text-[0.75rem] font-semibold tracking-[0.06em] text-recap-muted">
          <span className="mr-2 rounded-[0.25rem] border border-recap-key-edge px-2 py-0.5 text-recap-text">
            Space
          </span>
          {paused ? copy.chrome.play : copy.chrome.pause}
        </span>
      </footer>

      <RecapShareSheet
        open={sharing}
        onClose={() => setSharing(false)}
        copy={copy}
        year={view.story.year}
        storeName={view.storeName}
        nameAllowed={view.shareFirstName}
      />
    </main>
  )
}
