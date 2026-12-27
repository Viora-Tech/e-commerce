import { RECAP_BODY, RECAP_HEADING, RECAP_MUTED, RECAP_STAT } from '@/lib/recap-classes'
import RecapMonthBars from './recap-month-bars'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** Slide 2: "You ordered 6 times.", a bar per month with the busiest violet, and the totals. */
export default function SlideOrders({ slide, copy }: SlideProps<'orders'>) {
  const busiest = slide.busiestMonth
  const stats = [
    { value: String(slide.orders), label: copy.orders.ordersLabel(slide.orders) },
    { value: String(slide.items), label: copy.orders.itemsLabel(slide.items) },
    ...(busiest !== null
      ? [{ value: copy.orders.monthShort(busiest), label: copy.orders.busiestLabel }]
      : []),
  ]
  return (
    <RecapSlideFrame
      head={
        <>
          <h2 className={RECAP_HEADING}>{copy.orders.heading(slide.orders)}</h2>
          <p className={RECAP_BODY}>{copy.orders.body(slide.items, busiest)}</p>
        </>
      }
      picture={
        slide.months && busiest !== null ? (
          <div className="flex h-full w-full items-end pt-8 lg:items-center">
            <RecapMonthBars months={slide.months} busiest={busiest} copy={copy} />
          </div>
        ) : null
      }
    >
      <dl className="grid grid-cols-3 gap-4 border-t border-recap-line pt-5">
        {stats.map((s) => (
          <div key={s.label} className="flex flex-col-reverse">
            <dt className={RECAP_MUTED}>{s.label}</dt>
            <dd className={RECAP_STAT}>{s.value}</dd>
          </div>
        ))}
      </dl>
    </RecapSlideFrame>
  )
}
