import { RECAP_BODY, RECAP_HEADING, RECAP_MUTED, RECAP_STAT } from '@/lib/recap-classes'
import RecapSlideFrame from './recap-slide-frame'
import SlideSinceDots from './slide-since-dots'
import type { SlideProps } from './slide-types'

/** Slide 7: "With us since March 2025.", a dot per month for two years, and their points. */
export default function SlideSince({ slide, view, copy }: SlideProps<'since'>) {
  const [y = '', m = '1'] = slide.since.split('-')
  const { year } = view.story
  return (
    <RecapSlideFrame
      head={
        <>
          <h2 className={RECAP_HEADING}>
            {slide.newThisYear
              ? copy.since.headingNew(year)
              : copy.since.heading(copy.since.month(Number(m) - 1, y))}
          </h2>
          <p className={RECAP_BODY}>
            {slide.newThisYear ? copy.since.bodyNew : copy.since.body(slide.months)}
          </p>
        </>
      }
      picture={
        <SlideSinceDots
          dots={slide.dots}
          year={year}
          label={copy.since.dotsLabel(slide.dots.filter(Boolean).length)}
        />
      }
    >
      {slide.points ? (
        <div>
          <p className={RECAP_STAT}>{copy.since.points(slide.points)}</p>
          <p className={RECAP_MUTED}>{copy.since.pointsNote}</p>
        </div>
      ) : null}
    </RecapSlideFrame>
  )
}
