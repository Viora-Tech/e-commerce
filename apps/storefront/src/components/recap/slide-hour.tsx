import { hourBucket } from '@commerce/core/recap'
import { cn } from '@commerce/ui/lib/utils'
import { RECAP_BODY, RECAP_HEADING, RECAP_MUTED } from '@/lib/recap-classes'
import RecapHourRing from './recap-hour-ring'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/**
 * Slide 6, "Shopper type": a clock of orders per hour, the type the busiest hours earn ("Night
 * Owl", fixed rules in `hourBucket`) and how many orders earned it.
 */
export default function SlideHour({ slide, view, copy }: SlideProps<'hour'>) {
  const time = `${copy.hour.hourNumber(slide.hour)} ${copy.hour.amPm(slide.hour)}`
  const type = copy.hour.types[slide.bucket]
  const inBucket = slide.hours.reduce((n, c, h) => (hourBucket(h) === slide.bucket ? n + c : n), 0)
  return (
    <RecapSlideFrame
      pictureFirst
      head={<h2 className={RECAP_HEADING}>{copy.hour.heading(type)}</h2>}
      picture={
        <RecapHourRing hours={slide.hours} label={copy.hour.ringLabel(time)}>
          <p className="font-recap-body text-[1.75rem] font-semibold tracking-[-0.03em] text-recap-text lg:text-[2.75rem]">
            {time}
          </p>
          <p className={RECAP_MUTED}>{copy.hour.mostOrders}</p>
        </RecapHourRing>
      }
    >
      <div className="flex flex-col gap-1">
        <p className="font-recap-body text-[0.8125rem] font-medium text-recap-text">
          {copy.hour.earned}
        </p>
        <p className={cn(RECAP_BODY, 'text-[0.875rem]')}>
          {copy.hour.earnedLine(inBucket, view.story.orders, slide.bucket)}
        </p>
      </div>
    </RecapSlideFrame>
  )
}
