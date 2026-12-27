import { cn } from '@commerce/ui/lib/utils'
import { RECAP_BODY, RECAP_HEADING, RECAP_MUTED, RECAP_PILL_LIGHT } from '@/lib/recap-classes'
import RecapDayRing from './recap-day-ring'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** Slide 1: the year as a ring of days, the order days long and violet, then Start. */
export default function SlideIntro({ slide, view, copy }: SlideProps<'intro'>) {
  const { story } = view
  const days = slide.orderDays.length
  return (
    <RecapSlideFrame
      head={
        <h1 className={`${RECAP_HEADING} hidden lg:block`}>
          {copy.intro.titleWide(story.year, view.storeName)}
        </h1>
      }
      picture={
        <RecapDayRing
          orderDays={slide.orderDays}
          daysInYear={slide.daysInYear}
          label={copy.intro.ringLabel(days, story.year)}
          className="w-full max-w-[20rem] lg:max-w-[40rem]"
        >
          <p className="font-recap-body text-[1.75rem] font-semibold tracking-[-0.03em] text-recap-text lg:hidden">
            {copy.intro.title(story.year)}
          </p>
          <p className={`${RECAP_MUTED} lg:hidden`}>{copy.intro.at(view.storeName)}</p>
          <p className="hidden font-recap-body text-[4rem] font-semibold leading-none text-recap-text lg:block">
            {story.orders}
          </p>
          <p className={`${RECAP_MUTED} mt-2 hidden lg:block`}>{copy.intro.orders(story.orders)}</p>
        </RecapDayRing>
      }
    >
      <p className={cn(RECAP_BODY, 'text-center text-[0.875rem] lg:text-left lg:text-[1.125rem]')}>
        {copy.intro.body(story.firstName, days)}
      </p>
      <button
        type="button"
        data-recap-next
        className={`${RECAP_PILL_LIGHT} mx-auto min-w-[5.25rem] lg:mx-0 lg:min-w-[6rem] lg:self-start`}
      >
        {copy.intro.start}
      </button>
      <p className={`${RECAP_MUTED} hidden lg:block`}>{copy.chrome.keysHint}</p>
    </RecapSlideFrame>
  )
}
