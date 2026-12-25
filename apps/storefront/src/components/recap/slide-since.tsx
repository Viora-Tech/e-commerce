import { RECAP_BIG, RECAP_CHIP, RECAP_MUTED, RECAP_VIOLET_TEXT } from '@/lib/recap-classes'
import { recapMonth } from '@/lib/recap-format'
import RecapEyebrow from './recap-eyebrow'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** Slide 7: the month of their first order, a dot per month they ordered, and their points. */
export default function SlideSince({ slide, view, copy }: SlideProps<'since'>) {
  const month = recapMonth(slide.since)
  return (
    <RecapSlideFrame
      eyebrow={
        <RecapEyebrow>
          {slide.newThisYear
            ? copy.since.eyebrowNew(view.story.year)
            : copy.since.eyebrow(view.storeName)}
        </RecapEyebrow>
      }
      hero={
        <div className="flex h-full w-full flex-col justify-center">
          <p className={`${RECAP_BIG} text-[7.5rem] text-recap-text lg:text-[12rem]`}>
            {month.short}
          </p>
          <p className={`${RECAP_BIG} ${RECAP_VIOLET_TEXT} text-[7.5rem] lg:text-[12rem]`}>
            {month.year}
          </p>
          <p className={`${RECAP_MUTED} mt-4 max-w-[20rem]`}>
            {slide.newThisYear ? copy.since.welcome : copy.since.months(slide.months)}
          </p>
        </div>
      }
    >
      <div>
        <div className="flex flex-wrap gap-[0.4375rem]">
          {slide.dots.map((on, i) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: one dot per month, in calendar order.
              key={i}
              className={`size-[0.4375rem] rounded-full ${on ? 'bg-recap-gold' : 'bg-white/20'}`}
            />
          ))}
        </div>
        <p className="mt-2 text-[0.625rem] text-recap-muted">{copy.since.dots}</p>
      </div>
      {slide.points ? (
        <div className="rounded-[1.5rem] border border-white/10 bg-linear-to-br from-[#4a2a7a]/80 to-[#1d1230]/80 p-5">
          <p className="text-[0.625rem] font-semibold uppercase tracking-[0.22em] text-recap-gold">
            {copy.since.points}
          </p>
          <p className="mt-1 font-recap-display text-[2.75rem] font-black leading-none text-recap-gold">
            {slide.points.toLocaleString('en-IN')}
          </p>
          <div className="mt-3 flex gap-2">
            <span className={RECAP_CHIP}>{view.storeName}</span>
          </div>
        </div>
      ) : null}
    </RecapSlideFrame>
  )
}
