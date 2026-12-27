import { RECAP_BIG, RECAP_EYEBROW, RECAP_MUTED } from '@/lib/recap-classes'
import RecapHourRing from './recap-hour-ring'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** Slide 6: the hour most orders came in ("11 PM"), a ring of 24 hour keys and the bucket's name. */
export default function SlideHour({ slide, copy }: SlideProps<'hour'>) {
  const words = copy.hour.lines[slide.bucket]
  const time = `${copy.hour.hourNumber(slide.hour)} ${copy.hour.amPm(slide.hour)}`
  return (
    <RecapSlideFrame
      head={
        <>
          <p className={RECAP_EYEBROW}>{copy.hour.eyebrowAt}</p>
          <h2 className={`${RECAP_BIG} whitespace-nowrap text-[5rem] lg:text-[8rem]`}>{time}</h2>
        </>
      }
      hero={
        <RecapHourRing
          hours={slide.hours}
          hour={slide.hour}
          badge={words.badge}
          label={copy.hour.ringLabel(time)}
        />
      }
    >
      <p className={RECAP_MUTED}>
        {words.line} {words.tag}
      </p>
    </RecapSlideFrame>
  )
}
