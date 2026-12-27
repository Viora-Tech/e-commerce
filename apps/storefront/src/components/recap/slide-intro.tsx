import { RECAP_BIG, RECAP_HEADING, RECAP_MUTED, RECAP_SLANT_LIGHT } from '@/lib/recap-classes'
import RecapBand from './recap-band'
import RecapEyebrow from './recap-eyebrow'
import RecapPhoto from './recap-photo'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** Slide 1: the year in giant dark type, their top product on a violet band, "Arjun, this was your 2026." */
export default function SlideIntro({ slide, view, copy }: SlideProps<'intro'>) {
  const { story } = view
  return (
    <RecapSlideFrame
      heroFirst
      hero={
        <div className="relative h-full min-h-[18rem] w-full">
          <p
            aria-hidden
            className={`${RECAP_BIG} absolute top-[2%] left-4 text-[9.5rem] text-recap-key lg:top-[6%] lg:left-0 lg:text-[16rem]`}
          >
            {story.year}
          </p>
          <RecapBand
            className="inset-x-0 top-[24%] h-[56%] lg:left-[6%] lg:top-[18%] lg:h-[62%]"
            cut="6.5rem"
          />
          <RecapBand
            tone="lilac"
            className="right-0 bottom-0 h-[18%] w-[38%] lg:bottom-[4%] lg:w-[26%]"
            cut="3rem"
          />
          <RecapPhoto
            src={slide.image}
            alt=""
            className="absolute inset-x-[12%] top-[14%] bottom-[10%] lg:inset-x-[18%] lg:top-[4%] lg:bottom-[12%]"
          />
        </div>
      }
    >
      <RecapEyebrow tone="filled">{copy.intro.eyebrow}</RecapEyebrow>
      <h1 className={RECAP_HEADING}>{copy.intro.heading(story.firstName, story.year)}</h1>
      <p className={`${RECAP_MUTED} lg:hidden`}>{copy.intro.facts(story.orders, story.items)}</p>
      <p className={`${RECAP_MUTED} hidden lg:block`}>
        {copy.intro.factsWide(story.orders, story.items)}
      </p>
      <button type="button" data-recap-next className={`${RECAP_SLANT_LIGHT} ml-2 w-fit`}>
        {copy.intro.startShort}
        <span aria-hidden>→</span>
      </button>
    </RecapSlideFrame>
  )
}
