import { RECAP_EYEBROW, RECAP_HEADING, RECAP_MUTED, RECAP_TAG } from '@/lib/recap-classes'
import { recapDay } from '@/lib/recap-format'
import RecapBand from './recap-band'
import RecapKeycap from './recap-keycap'
import RecapPhoto from './recap-photo'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** One-order story, slide 1: "Arjun, you chose well." with the product they chose. */
export default function SlidePick({ slide, view, copy }: SlideProps<'pick'>) {
  return (
    <RecapSlideFrame
      head={
        <>
          <p className={RECAP_EYEBROW}>{copy.pick.eyebrowYear(view.story.year)}</p>
          <h1 className={RECAP_HEADING}>{copy.pick.heading(view.story.firstName)}</h1>
        </>
      }
      hero={
        <div className="relative h-full min-h-[14rem] w-full">
          <RecapBand className="inset-y-[22%] right-0 left-0 lg:left-[6%]" cut="5.5rem" />
          <RecapPhoto
            src={slide.image}
            alt={slide.title}
            tilt="left"
            className="absolute inset-x-[10%] top-0 bottom-0"
          />
        </div>
      }
    >
      {slide.vendor ? <p className={RECAP_TAG}>{slide.vendor}</p> : null}
      <div>
        <p className="font-recap-display text-[1.875rem] font-black italic leading-[1.05] tracking-[-0.02em] text-recap-text text-balance lg:text-[2.5rem]">
          {slide.title}
        </p>
        {slide.variantTitle ? <p className={RECAP_MUTED}>{slide.variantTitle}</p> : null}
      </div>
      <p className={RECAP_MUTED}>{copy.pick.body(recapDay(slide.orderedOn))}</p>
      {slide.deliveredInDays !== null ? (
        <div className="grid grid-cols-2 gap-3">
          <RecapKeycap
            value={copy.pick.doorValue(slide.deliveredInDays)}
            label={copy.pick.doorLabel}
            tone="violet"
          />
        </div>
      ) : null}
    </RecapSlideFrame>
  )
}
