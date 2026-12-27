import type { RecapSlide as Slide } from '@commerce/core/recap'
import type { RecapContent } from '@/data/recap'
import RecapSoundButton from './recap-sound-button'

type RecapPlayerTopProps = {
  slides: Slide[]
  index: number
  /** The current bar stops filling (paused, held, sharing, or the last slide). */
  stopped: boolean
  slideMs: number
  storeName: string
  logoUrl: string | null
  sound: boolean
  copy: RecapContent
  onSound: () => void
  onFilled: () => void
}

/**
 * The player's top bar (Figma 8): a thin bar per slide (seen ones white, the current one filling
 * violet), the shop's logo, the speaker toggle and ✕.
 */
export default function RecapPlayerTop({
  slides,
  index,
  stopped,
  slideMs,
  storeName,
  logoUrl,
  sound,
  copy,
  onSound,
  onFilled,
}: RecapPlayerTopProps) {
  const total = slides.length
  const last = index === total - 1
  return (
    <header className="pointer-events-none absolute inset-x-0 top-0 z-20 mx-auto max-w-[90rem] px-6 pt-[max(1.25rem,env(safe-area-inset-top))] lg:px-[5rem] lg:pt-6">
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
            className="h-[0.125rem] flex-1 overflow-hidden rounded-[0.0625rem] bg-recap-line"
          >
            <div
              className={`h-full origin-left ${i < index ? 'bg-white' : 'bg-recap-lilac'} ${i < index || (i === index && last) ? '' : i === index ? 'motion-safe:animate-recap-fill' : 'scale-x-0'}`}
              style={
                i === index && !last
                  ? {
                      animationDuration: `${slideMs}ms`,
                      animationPlayState: stopped ? 'paused' : 'running',
                    }
                  : undefined
              }
              onAnimationEnd={i === index && !last ? onFilled : undefined}
            />
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center justify-between gap-3">
        <a
          href="/"
          className="pointer-events-auto flex min-h-11 items-center no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-recap-lilac"
          aria-label={storeName}
        >
          {logoUrl ? (
            // biome-ignore lint/performance/noImgElement: a merchant logo of unknown size from the media library.
            <img
              src={logoUrl}
              alt={storeName}
              className="h-[1.375rem] w-auto max-w-[8rem] object-contain object-left"
            />
          ) : (
            <span className="font-recap-body text-[1rem] font-semibold text-recap-text">
              {storeName}
            </span>
          )}
        </a>
        <div className="pointer-events-auto -mr-3 flex items-center">
          <RecapSoundButton on={sound} label={copy.chrome.sound} onToggle={onSound} />
          <a
            href="/"
            className="grid size-11 place-items-center text-recap-text no-underline focus-visible:outline-2 focus-visible:outline-recap-lilac"
          >
            <svg
              viewBox="0 0 20 20"
              className="size-5"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              aria-hidden
            >
              <path d="M5 5l10 10M15 5L5 15" strokeLinecap="round" />
            </svg>
            <span className="sr-only">{copy.chrome.close}</span>
          </a>
        </div>
      </div>
    </header>
  )
}
