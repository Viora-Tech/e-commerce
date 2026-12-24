import { RECAP_CHIP, RECAP_GOLD_CHIP, RECAP_HEADING, RECAP_MUTED } from '@/lib/recap-classes'
import { recapDay } from '@/lib/recap-format'
import RecapEyebrow from './recap-eyebrow'
import RecapPhoto from './recap-photo'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** One-order story, slide 1: "One order. One great pick." with the product they chose. */
export default function SlidePick({ slide, view, copy }: SlideProps<'pick'>) {
  return (
    <RecapSlideFrame
      wordsFirst
      eyebrow={
        <RecapEyebrow>{copy.pick.eyebrow(view.story.firstName, view.story.year)}</RecapEyebrow>
      }
      hero={
        <div className="relative flex h-full w-full items-center justify-center">
          <div
            aria-hidden
            className="absolute aspect-square h-[88%] rounded-full border border-recap-gold/25"
          />
          <RecapPhoto src={slide.image} alt={slide.title} tilt="left" className="h-[80%] w-[80%]" />
        </div>
      }
    >
      <h1 className={RECAP_HEADING}>
        {copy.pick.one}
        <br />
        <span className="text-recap-gold">{copy.pick.great}</span>
      </h1>
      <div>
        {slide.vendor ? (
          <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.22em] text-recap-text/70">
            {slide.vendor}
          </p>
        ) : null}
        <p className="font-recap-display text-[1.375rem] font-extrabold leading-tight">
          {slide.title}
        </p>
        {slide.variantTitle ? <p className={RECAP_MUTED}>{slide.variantTitle}</p> : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <span className={RECAP_CHIP}>{copy.pick.ordered(recapDay(slide.orderedOn))}</span>
        {slide.deliveredInDays !== null ? (
          <span className={RECAP_GOLD_CHIP}>{copy.pick.door(slide.deliveredInDays)}</span>
        ) : null}
      </div>
    </RecapSlideFrame>
  )
}
