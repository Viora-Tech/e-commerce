import { RECAP_BIG, RECAP_EYEBROW, RECAP_MUTED } from '@/lib/recap-classes'
import RecapMonthKeys from './recap-month-keys'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** Slide 2: the giant order count beside "ORDERS / 9 ITEMS", and a key per month lit by orders. */
export default function SlideOrders({ slide, view, copy }: SlideProps<'orders'>) {
  const months = slide.months
  const busiest = slide.busiestMonth
  return (
    <RecapSlideFrame
      head={
        <>
          <p className={RECAP_EYEBROW}>{copy.orders.eyebrowYear(view.story.year)}</p>
          <h2 className="flex items-center gap-4">
            <span className={`${RECAP_BIG} text-[9.5rem] lg:text-[16rem]`}>{slide.orders}</span>
            <span className="flex flex-col font-recap-display text-[1.875rem] font-black italic uppercase leading-[0.95] tracking-[-0.02em] text-recap-text lg:text-[3rem]">
              <span>{copy.orders.orders(slide.orders)}</span>
              <span>{copy.orders.itemsShort(slide.items)}</span>
            </span>
          </h2>
        </>
      }
      hero={
        months && busiest !== null ? (
          <div className="flex h-full w-full items-end px-4 lg:items-center lg:px-0">
            <RecapMonthKeys months={months} busiest={busiest} copy={copy} />
          </div>
        ) : null
      }
    >
      {months && busiest !== null ? (
        <>
          <p className="inline-flex w-fit items-center rounded-[0.25rem] bg-recap-cyan px-2.5 py-1 font-recap-label text-[0.75rem] font-bold uppercase tracking-[0.1em] text-recap-ink">
            {copy.orders.busiestTag(busiest)}
          </p>
          <p className={RECAP_MUTED}>{copy.orders.keysNote(busiest)}</p>
        </>
      ) : null}
    </RecapSlideFrame>
  )
}
