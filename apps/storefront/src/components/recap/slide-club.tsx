import { RECAP_BODY, RECAP_HEADING, RECAP_MUTED } from '@/lib/recap-classes'
import { recapDay } from '@/lib/recap-format'
import RecapDotGrid from './recap-dot-grid'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/**
 * One-order story, slide 2: "You weren't alone." over a field of dots with one violet "you".
 * The count is the shoppers of their brand, else the orders to their city, else the store's new
 * shoppers ("same product" counts are not recorded).
 */
export default function SlideClub({ slide, view, copy }: SlideProps<'club'>) {
  const c = copy.club
  const line = slide.brand
    ? c.brand(slide.brand.shoppers, slide.brand.name)
    : slide.city
      ? c.city(slide.city.orders, slide.city.name)
      : c.store(slide.newCustomers, view.storeName)
  const pick = view.story.slides.find((s) => s.id === 'pick')
  return (
    <RecapSlideFrame
      head={
        <>
          <h2 className={RECAP_HEADING}>{c.heading}</h2>
          <p className={RECAP_BODY}>{line}</p>
        </>
      }
      picture={<RecapDotGrid you={c.you} label={c.dotsLabel} />}
    >
      {pick?.id === 'pick' && pick.deliveredInDays !== null ? (
        <div>
          <p className="font-recap-body text-[0.875rem] font-medium text-recap-text">
            {c.delivered(pick.deliveredInDays)}
          </p>
          <p className={RECAP_MUTED}>{c.ordered(recapDay(pick.orderedOn))}</p>
        </div>
      ) : null}
    </RecapSlideFrame>
  )
}
