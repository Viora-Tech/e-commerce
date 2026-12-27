import type { RecapContent } from '@/data/recap'
import { RECAP_PILL_NEXT } from '@/lib/recap-classes'

type RecapPlayerFooterProps = {
  chapter: string
  first: boolean
  last: boolean
  copy: RecapContent
  onBack: () => void
  onNext: () => void
}

/** The player's footer (Figma 8): Back, the chapter's name, and the white Next pill. */
export default function RecapPlayerFooter({
  chapter,
  first,
  last,
  copy,
  onBack,
  onNext,
}: RecapPlayerFooterProps) {
  return (
    <footer className="pointer-events-none absolute inset-x-0 bottom-0 z-20 mx-auto grid max-w-[90rem] grid-cols-[1fr_auto_1fr] items-center px-6 pb-[max(1.375rem,env(safe-area-inset-bottom))] lg:px-[5rem] lg:pb-8">
      <span>
        {first ? null : (
          <button
            type="button"
            onClick={onBack}
            aria-label={copy.chrome.backSlide}
            className="pointer-events-auto -ml-2 min-h-11 px-2 font-recap-body text-[0.8125rem] text-recap-muted touch-manipulation focus-visible:outline-2 focus-visible:outline-recap-lilac"
          >
            ‹ {copy.chrome.back}
          </button>
        )}
      </span>
      <span className="max-w-[10rem] text-center font-recap-body text-[0.75rem] text-recap-muted">
        {chapter}
      </span>
      <span className="flex justify-end">
        {last ? null : (
          <button
            type="button"
            onClick={onNext}
            aria-label={copy.chrome.nextSlide}
            className={`${RECAP_PILL_NEXT} pointer-events-auto`}
          >
            {copy.chrome.next} ›
          </button>
        )}
      </span>
    </footer>
  )
}
