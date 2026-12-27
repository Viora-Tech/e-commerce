import type { ReactNode } from 'react'
import RecapGlow from './recap-glow'

type RecapSlideFrameProps = {
  /** The eyebrow and the headline: top of a phone, top of the left column on a computer. */
  head?: ReactNode
  /** The photo, band or big number: middle of a phone (edge to edge), right half of a computer. */
  hero?: ReactNode
  /** The tiles and the body line: bottom of a phone, under the head on a computer. */
  children?: ReactNode
  /** The hero above the head on a phone (the intro). */
  heroFirst?: boolean
  /** The deep violet light low behind the hero (top product). */
  glow?: boolean
}

/**
 * One recap slide's frame (Figma "Year recap 2026", "7 · Redesign samples", 390 × 844 and
 * 1440 × 900): the ink background, the words on the left and the hero on the right on a computer,
 * stacked on a phone. The top bar and progress belong to the player.
 */
export default function RecapSlideFrame({
  head,
  hero,
  children,
  heroFirst = false,
  glow = false,
}: RecapSlideFrameProps) {
  return (
    <section className="relative flex h-full w-full overflow-hidden bg-recap-ink">
      {glow ? (
        <RecapGlow
          kind="violet"
          className="inset-x-[-20%] top-[30%] bottom-[-20%] lg:inset-x-auto lg:top-[10%] lg:right-0 lg:bottom-0 lg:w-[60%]"
        />
      ) : null}
      <div className="relative z-10 mx-auto flex h-full w-full max-w-[90rem] flex-col gap-5 px-4 pt-[max(4.875rem,calc(env(safe-area-inset-top)+4.125rem))] pb-[max(2rem,env(safe-area-inset-bottom))] lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:items-center lg:gap-12 lg:px-[5rem] lg:pt-[7.5rem] lg:pb-[7rem]">
        <div className="contents lg:flex lg:flex-col lg:gap-6">
          {head ? (
            <div className="order-1 flex flex-col gap-1.5 motion-safe:animate-recap-in lg:order-none">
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
          className={`relative -mx-4 flex min-h-0 flex-1 items-center justify-center lg:order-none lg:mx-0 lg:h-full ${heroFirst ? 'order-0' : 'order-2'}`}
        >
          {hero}
        </div>
      </div>
    </section>
  )
}
