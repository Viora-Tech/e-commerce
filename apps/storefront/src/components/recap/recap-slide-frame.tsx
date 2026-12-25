import type { ReactNode } from 'react'
import RecapGlow from './recap-glow'

type RecapSlideFrameProps = {
  /** The pill; on a phone it sits over the hero, on a computer over the words. */
  eyebrow?: ReactNode
  /** The big number, word or photo: middle of a phone, left half of a computer. */
  hero: ReactNode
  /** The words and cards: bottom of a phone, right half of a computer. */
  children: ReactNode
  glow?: 'violet' | 'gold'
  /** Words first on a phone (headline slides like "One order."). */
  wordsFirst?: boolean
}

/**
 * One recap slide's frame (Figma "Year recap 2026", 390 × 844 and 1440 × 900): the purple to
 * ink gradient, a light, and the hero and words placed for a phone or a wide screen. The top bar
 * and progress belong to the player.
 */
export default function RecapSlideFrame({
  eyebrow,
  hero,
  children,
  glow = 'violet',
  wordsFirst = false,
}: RecapSlideFrameProps) {
  return (
    <section className="relative flex h-full w-full overflow-hidden bg-linear-to-b from-recap-plum via-recap-night via-50% to-recap-ink">
      <RecapGlow
        kind={glow}
        className="left-1/2 top-[18%] h-[34rem] w-[34rem] -translate-x-1/2 lg:left-[28%] lg:top-[48%] lg:h-[46rem] lg:w-[46rem] lg:-translate-y-1/2"
      />
      <RecapGlow
        kind="low"
        className="-bottom-40 -left-20 h-[28rem] w-[28rem] opacity-60 lg:-bottom-60 lg:h-[40rem] lg:w-[40rem]"
      />
      <div className="relative z-10 mx-auto flex h-full w-full max-w-[90rem] flex-col gap-5 px-7 pb-9 pt-[5.75rem] lg:grid lg:grid-cols-[1.15fr_1fr] lg:items-center lg:gap-16 lg:px-[6rem] lg:pb-[5.5rem] lg:pt-[7rem]">
        {eyebrow ? <div className="lg:hidden">{eyebrow}</div> : null}
        <div
          className={`flex min-h-0 flex-1 items-center lg:h-full lg:justify-center ${wordsFirst ? 'order-2 lg:order-none' : ''}`}
        >
          {hero}
        </div>
        <div
          className={`flex flex-col gap-4 motion-safe:animate-recap-in lg:max-w-[30rem] ${wordsFirst ? 'order-1 lg:order-none' : ''}`}
        >
          {eyebrow ? <div className="hidden lg:block">{eyebrow}</div> : null}
          {children}
        </div>
      </div>
    </section>
  )
}
