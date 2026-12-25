import { RECAP_BIG, RECAP_CARD, RECAP_HEADING, RECAP_VIOLET_TEXT } from '@/lib/recap-classes'
import RecapEyebrow from './recap-eyebrow'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** The rank slide (top quarter only): "TOP 5%", a bar of all shoppers with them marked. */
export default function SlideRank({ slide, view, copy }: SlideProps<'rank'>) {
  const [top, pct] = copy.rank.top(slide.topPercent).split(' ')
  return (
    <RecapSlideFrame
      eyebrow={<RecapEyebrow>{copy.rank.eyebrow}</RecapEyebrow>}
      hero={
        <div className="flex h-full w-full flex-col justify-center">
          <p className={`${RECAP_BIG} text-[6.5rem] text-recap-text lg:text-[10rem]`}>{top}</p>
          <p className={`${RECAP_BIG} ${RECAP_VIOLET_TEXT} text-[10rem] lg:text-[16rem]`}>{pct}</p>
          <p className="mt-3 text-[1rem] font-medium text-recap-muted lg:hidden">
            {copy.rank.of(view.storeName, view.story.year)}
          </p>
        </div>
      }
    >
      <h2 className={`${RECAP_HEADING} hidden lg:block`}>{copy.rank.wide}</h2>
      <p className="hidden text-[0.9375rem] text-recap-muted lg:block">
        {copy.rank.of(view.storeName, view.story.year)}
      </p>
      <div className={RECAP_CARD}>
        <div className="relative h-2 rounded-full bg-linear-to-r from-white/15 via-recap-violet/70 to-recap-gold">
          <span
            className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-recap-ink bg-recap-gold"
            style={{ left: `${100 - slide.topPercent}%` }}
          />
        </div>
        <div className="mt-2 flex justify-between text-[0.6875rem] text-recap-muted">
          <span>{copy.rank.all}</span>
          <span className="font-semibold text-recap-gold">{copy.rank.you}</span>
        </div>
      </div>
      <p className="text-[0.6875rem] text-recap-muted">{copy.rank.note}</p>
    </RecapSlideFrame>
  )
}
