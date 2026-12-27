import { RECAP_BODY, RECAP_EYEBROW, RECAP_HEADING, RECAP_MUTED } from '@/lib/recap-classes'
import { recapDay } from '@/lib/recap-format'
import RecapGlow from './recap-glow'
import RecapPhoto from './recap-photo'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** One-order story, slide 1 ("Your pick"): the product they chose on a violet glow. */
export default function SlidePick({ slide, view, copy }: SlideProps<'pick'>) {
  return (
    <RecapSlideFrame
      head={
        <>
          <p className={RECAP_EYEBROW}>{copy.pick.eyebrow(view.story.year)}</p>
          <h1 className={`${RECAP_HEADING} line-clamp-3`}>{slide.title}</h1>
          {slide.vendor || slide.variantTitle ? (
            <p className={RECAP_MUTED}>
              {[slide.vendor, slide.variantTitle].filter(Boolean).join(' · ')}
            </p>
          ) : null}
        </>
      }
      picture={
        <div className="relative flex h-full min-h-[12rem] w-full items-center justify-center">
          <RecapGlow className="inset-[-10%]" />
          <RecapPhoto src={slide.image} alt={slide.title} className="h-[78%] w-[78%]" />
        </div>
      }
    >
      <p className={RECAP_BODY}>{copy.pick.body(recapDay(slide.orderedOn))}</p>
    </RecapSlideFrame>
  )
}
