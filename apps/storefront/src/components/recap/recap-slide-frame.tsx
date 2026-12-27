import type { ReactNode } from 'react'

type RecapSlideFrameProps = {
  /** The one big sentence and the words under it: top of a phone, left on a computer. */
  head?: ReactNode
  /** The data picture: middle of a phone, right half of a computer. */
  picture?: ReactNode
  /** Stats or buttons under the picture on a phone, under the words on a computer. */
  children?: ReactNode
  /** Centre the words (rank, the phone intro). */
  centered?: boolean
  /** On a phone, the picture comes before the words (Shopper type). */
  pictureFirst?: boolean
}

/**
 * One recap slide's frame (Figma "Year recap 2026", "8 · Calm data style", 390 × 844 and
 * 1440 × 900): the ink background, the words and the picture placed for a phone or a wide
 * screen. The top bar, progress and footer belong to the player.
 */
export default function RecapSlideFrame({
  head,
  picture,
  children,
  centered = false,
  pictureFirst = false,
}: RecapSlideFrameProps) {
  return (
    <section className="relative flex h-full w-full overflow-hidden bg-recap-ink">
      <div className="relative mx-auto flex h-full w-full max-w-[90rem] flex-col gap-6 px-6 pt-[max(6.5rem,calc(env(safe-area-inset-top)+5.75rem))] pb-[max(6rem,calc(env(safe-area-inset-bottom)+5.25rem))] lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-center lg:gap-16 lg:px-[5rem] lg:pt-[7rem] lg:pb-[7rem]">
        <div className="contents lg:flex lg:flex-col lg:gap-8">
          {head ? (
            <div
              className={`${pictureFirst ? 'order-2' : 'order-1'} flex flex-col gap-4 motion-safe:animate-recap-in lg:order-none ${centered ? 'items-center text-center lg:items-start lg:text-left' : ''}`}
            >
              {head}
            </div>
          ) : null}
          {children ? (
            <div className="order-3 flex flex-col gap-4 motion-safe:animate-recap-in lg:order-none">
              {children}
            </div>
          ) : null}
        </div>
        <div
          className={`relative flex min-h-0 items-center justify-center lg:order-none lg:h-full lg:flex-1 ${pictureFirst ? 'order-1 pt-4' : 'order-2 flex-1'}`}
        >
          {picture}
        </div>
      </div>
    </section>
  )
}
