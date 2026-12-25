import { RECAP_BIG, RECAP_HEADING, RECAP_MUTED } from '@/lib/recap-classes'
import RecapEyebrow from './recap-eyebrow'
import RecapPhoto from './recap-photo'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** Slide 1: the year in giant faded type, their top product over it, "Arjun, this was your 2026." */
export default function SlideIntro({ slide, view, copy, total }: SlideProps<'intro'>) {
  const { story } = view
  return (
    <RecapSlideFrame
      hero={
        <div className="relative flex h-full w-full items-center justify-center">
          <p
            aria-hidden
            className={`${RECAP_BIG} absolute top-[4%] text-[9.5rem] text-white/12 lg:top-auto lg:text-[18rem]`}
          >
            {story.year}
          </p>
          <RecapPhoto
            src={slide.image}
            alt=""
            tilt="left"
            className="h-[80%] w-[80%] lg:h-[70%] lg:w-[70%]"
          />
        </div>
      }
    >
      <RecapEyebrow>{copy.intro.eyebrow}</RecapEyebrow>
      <h1 className={RECAP_HEADING}>{copy.intro.heading(story.firstName, story.year)}</h1>
      <p className={`${RECAP_MUTED} lg:hidden`}>{copy.intro.body(total)}</p>
      <p className={`${RECAP_MUTED} hidden lg:block`}>{copy.intro.bodyWide(total)}</p>
      <button
        type="button"
        data-recap-next
        className="hidden w-fit items-center gap-3 rounded-full bg-linear-to-b from-recap-gold-soft to-recap-gold py-1.5 pl-5 pr-1.5 text-[0.9375rem] font-bold text-recap-ink lg:inline-flex"
      >
        {copy.intro.start}
        <span
          aria-hidden
          className="grid size-7 place-items-center rounded-full bg-recap-ink text-recap-gold"
        >
          →
        </span>
      </button>
    </RecapSlideFrame>
  )
}
