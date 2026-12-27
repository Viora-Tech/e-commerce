import { RECAP_BIG, RECAP_EYEBROW, RECAP_MUTED } from '@/lib/recap-classes'
import RecapBand from './recap-band'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** The rank slide (top quarter only): "TOP 5%" on a violet band, a bar with how far up they are. */
export default function SlideRank({ slide, view, copy }: SlideProps<'rank'>) {
  const [top, pct] = copy.rank.top(slide.topPercent).split(' ')
  const of = copy.rank.of(view.storeName, view.story.year)
  return (
    <RecapSlideFrame
      head={<p className={RECAP_EYEBROW}>{copy.rank.eyebrow}</p>}
      hero={
        <div className="relative flex h-full min-h-[18rem] w-full items-center">
          <RecapBand className="inset-y-[10%] right-0 left-0 lg:left-[4%]" cut="5rem" />
          <div className="relative flex w-full flex-col px-6 lg:px-16">
            <h2 className="flex flex-col">
              <span className={`${RECAP_BIG} text-[4.5rem] lg:text-[7rem]`}>{top}</span>
              <span className={`${RECAP_BIG} text-[8.5rem] lg:text-[13rem]`}>{pct}</span>
            </h2>
            <p className="mt-4 font-recap-label text-[0.8125rem] font-bold uppercase tracking-[0.1em] text-recap-text">
              {of}
            </p>
          </div>
        </div>
      }
    >
      <div
        className="h-2 overflow-hidden rounded-full bg-recap-key"
        role="img"
        aria-label={copy.rank.top(slide.topPercent)}
      >
        <div
          className="h-full rounded-full bg-linear-to-r from-recap-violet to-recap-cyan"
          style={{ width: `${100 - slide.topPercent}%` }}
        />
      </div>
      <p className={RECAP_MUTED}>{copy.rank.note}</p>
    </RecapSlideFrame>
  )
}
