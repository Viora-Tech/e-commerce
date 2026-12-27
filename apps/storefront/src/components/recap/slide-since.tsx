import { RECAP_BIG, RECAP_EYEBROW, RECAP_MUTED } from '@/lib/recap-classes'
import { recapMonth } from '@/lib/recap-format'
import RecapKeycap from './recap-keycap'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** Slide 7: the month of their first order, a key per month for two years, and their points. */
export default function SlideSince({ slide, view, copy }: SlideProps<'since'>) {
  const month = recapMonth(slide.since)
  const { year } = view.story
  return (
    <RecapSlideFrame
      head={
        <>
          <p className={RECAP_EYEBROW}>
            {slide.newThisYear ? copy.since.eyebrowNew(year) : copy.since.eyebrow(view.storeName)}
          </p>
          <h2 className={`${RECAP_BIG} flex flex-col text-[5.5rem] uppercase lg:text-[9rem]`}>
            <span>{month.short}</span>
            <span>{month.year}</span>
          </h2>
        </>
      }
      hero={
        <div className="w-full px-4 lg:px-0">
          <div
            className="grid grid-cols-12 gap-1.5 lg:gap-2"
            role="img"
            aria-label={copy.since.keysLabel}
          >
            {slide.dots.map((on, i) => (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: one key per month, in calendar order.
                key={i}
                className={`aspect-square rounded-[0.25rem] ${on ? 'bg-recap-violet' : 'bg-recap-key'}`}
              />
            ))}
          </div>
          <div className="mt-2 flex justify-between font-recap-label text-[0.625rem] font-semibold text-recap-muted">
            <span>{year - 1}</span>
            <span>{year}</span>
          </div>
        </div>
      }
    >
      {slide.points ? (
        <RecapKeycap
          value={copy.since.pointsValue(slide.points)}
          label={copy.since.pointsLabel}
          tone="violet"
          size="lg"
        />
      ) : null}
      <p className={RECAP_MUTED}>
        {slide.newThisYear ? copy.since.welcome : copy.since.months(slide.months)}
      </p>
    </RecapSlideFrame>
  )
}
