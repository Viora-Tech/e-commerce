'use client'

import { type MouseEvent, type PointerEvent, useEffect, useRef, useState } from 'react'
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

      <header className="pointer-events-none absolute inset-x-0 top-0 z-20 mx-auto max-w-[90rem] px-4 pt-[max(0.75rem,env(safe-area-inset-top))] lg:px-[6rem] lg:pt-8">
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
              className="h-[0.1875rem] flex-1 overflow-hidden rounded-full bg-white/25"
            >
              <div
                className={`h-full origin-left rounded-full bg-white/95 ${i < index || (i === index && last) ? '' : i === index ? 'motion-safe:animate-recap-fill' : 'scale-x-0'}`}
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
        <div className="mt-3 flex items-center justify-between gap-3">
          <a
            href="/"
            className="pointer-events-auto flex min-h-9 items-center no-underline"
            aria-label={view.storeName}
          >
            {view.logoUrl ? (
              // biome-ignore lint/performance/noImgElement: a merchant logo of unknown size from the media library.
              <img
                src={view.logoUrl}
                alt={view.storeName}
                className="h-7 w-auto max-w-[9rem] object-contain object-left lg:h-8"
              />
            ) : (
              <span className="font-recap-display text-[1.125rem] font-extrabold text-recap-text">
                {view.storeName}
              </span>
            )}
          </a>
          <div className="pointer-events-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSharing(true)}
              className="rounded-full bg-white/12 px-4 py-2 text-[0.8125rem] font-semibold text-recap-text backdrop-blur-md focus-visible:outline-2 focus-visible:outline-recap-gold"
            >
              {copy.chrome.share}
            </button>
            <a
              href="/"
              aria-label={copy.chrome.close}
              className="grid size-9 place-items-center rounded-full bg-white/12 text-recap-text no-underline backdrop-blur-md focus-visible:outline-2 focus-visible:outline-recap-gold"
            >
              ✕
            </a>
          </div>
        </div>
      </header>

      <footer className="pointer-events-none absolute inset-x-0 bottom-0 z-20 mx-auto hidden max-w-[90rem] items-center justify-between px-[6rem] pb-8 text-[0.75rem] text-recap-muted lg:flex">
        <span className="font-semibold tracking-[0.18em] text-recap-text/80">
          {copy.chrome.counter(index + 1, total)}
        </span>
        <span className="flex items-center gap-4">
          <span className="pointer-events-auto flex items-center gap-1">
            <button
              type="button"
              onClick={() => go(-1)}
              aria-label={copy.chrome.back}
              className="grid size-8 place-items-center rounded-md border border-white/15 text-recap-text disabled:opacity-40"
              disabled={index === 0}
            >
              ←
            </button>
            <button
              type="button"
              onClick={() => go(1)}
              aria-label={copy.chrome.next}
              className="grid size-8 place-items-center rounded-md border border-white/15 text-recap-text disabled:opacity-40"
              disabled={last}
            >
              →
            </button>
          </span>
          <span>{copy.chrome.move}</span>
          <span className="rounded-md border border-white/15 px-2 py-1 text-recap-text">Space</span>
          <span>{paused ? copy.chrome.play : copy.chrome.pauseHint}</span>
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
