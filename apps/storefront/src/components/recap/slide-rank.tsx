import { cn } from '@commerce/ui/lib/utils'
import { RECAP_BODY, RECAP_MUTED } from '@/lib/recap-classes'
import RecapRankBars from './recap-rank-bars'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** The rank slide (top quarter only): "Top 5%" and a row of shoppers with one tall violet "you". */
export default function SlideRank({ slide, view, copy }: SlideProps<'rank'>) {
  const top = copy.rank.top(slide.topPercent)
  return (
    <RecapSlideFrame
      centered
      head={
        <>
          <h2 className="font-recap-body text-[3.5rem] font-semibold leading-none tracking-[-0.04em] text-recap-text lg:text-[6.5rem]">
            {top}
          </h2>
          <p className={cn(RECAP_MUTED, 'text-[0.8125rem] lg:text-[1rem]')}>
            {copy.rank.of(view.storeName)}
          </p>
        </>
      }
      picture={
        <div className="flex w-full flex-col items-center gap-6 pt-6">
          <RecapRankBars topPercent={slide.topPercent} you={copy.rank.you} label={top} />
          <p className={cn(RECAP_BODY, 'text-center text-[0.875rem]')}>{copy.rank.body}</p>
        </div>
      }
    >
      <p className={`${RECAP_MUTED} text-center lg:text-left`}>{copy.rank.note}</p>
    </RecapSlideFrame>
  )
}
