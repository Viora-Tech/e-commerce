'use client'

import { type MouseEvent, type PointerEvent, useEffect, useRef, useState } from 'react'
import { recapCopy } from '@/lib/recap-copy'
import { RECAP_SOUND_KEY, RECAP_SOUND_URL } from '@/lib/recap-sound'
import type { RecapView } from '@/lib/recap-view'
import RecapPlayerFooter from './recap-player-footer'
import RecapPlayerTop from './recap-player-top'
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
 * Space pauses, M turns sound on or off, a click anywhere goes on. Buttons inside a slide marked `data-recap-stay` keep
 * their own click; `data-recap-share` opens the share sheet; `data-recap-next` goes on.
 */
export default function RecapPlayer({ view, locale }: RecapPlayerProps) {
  // Hooks
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [held, setHeld] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [sound, setSound] = useState(false)
  const [touched, setTouched] = useState(false)
  const start = useRef<{ x: number; y: number; at: number } | null>(null)

  useEffect(() => {
    // Sound is on unless the shopper turned it off before.
    setSound(window.localStorage.getItem(RECAP_SOUND_KEY) !== 'off')
    // Browsers only play sound after a tap or key press, so the music waits for the first one
    // (normally the Start button).
    const onFirst = () => setTouched(true)
    window.addEventListener('pointerdown', onFirst, { once: true })
    window.addEventListener('keydown', onFirst, { once: true })
    return () => {
      window.removeEventListener('pointerdown', onFirst)
      window.removeEventListener('keydown', onFirst)
    }
  }, [])

  useEffect(() => {
    if (!RECAP_SOUND_URL || !sound || !touched) return
    const audio = new Audio(RECAP_SOUND_URL)
    audio.loop = true
    audio.volume = 0.6
    const play = () => audio.play().catch(() => undefined)
    // Stop when the page is hidden (another tab, phone locked) and carry on when it is back.
    const onVisible = () => (document.hidden ? audio.pause() : play())
    play()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      audio.pause()
    }
  }, [sound, touched])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (sharing) {
        if (e.key === 'Escape') setSharing(false)
        return
      }
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(view.story.slides.length - 1, i + 1))
      else if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1))
      else if (e.key === ' ') setPaused((p) => !p)
      else if (e.key === 'm' || e.key === 'M') toggleSound()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Helpers
  const go = (step: number) =>
    setIndex((i) => Math.min(view.story.slides.length - 1, Math.max(0, i + step)))
  const toggleSound = () =>
    setSound((on) => {
      window.localStorage.setItem(RECAP_SOUND_KEY, on ? 'off' : 'on')
      return !on
    })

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

      <RecapPlayerTop
        slides={slides}
        index={index}
        stopped={stopped}
        slideMs={SLIDE_MS}
        storeName={view.storeName}
        logoUrl={view.logoUrl}
        sound={sound}
        copy={copy}
        onSound={toggleSound}
        onFilled={() => go(1)}
      />

      <RecapPlayerFooter
        chapter={slide ? copy.chapters[slide.id] : ''}
        first={index === 0}
        last={last}
        copy={copy}
        onBack={() => go(-1)}
        onNext={() => go(1)}
      />

      <RecapShareSheet open={sharing} onClose={() => setSharing(false)} copy={copy} view={view} />
    </main>
  )
}
