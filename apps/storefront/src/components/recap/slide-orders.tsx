import { RECAP_BIG, RECAP_CARD, RECAP_HEADING, RECAP_VIOLET_TEXT } from '@/lib/recap-classes'
import RecapEyebrow from './recap-eyebrow'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** Slide 2: the giant order count, the items inside, and the busiest month's bars. */
export default function SlideOrders({ slide, copy }: SlideProps<'orders'>) {
  const most = Math.max(1, ...(slide.months ?? [1]))
  const wide = copy.orders.wide(slide.orders, slide.items)
  return (
    <RecapSlideFrame
      eyebrow={<RecapEyebrow>{copy.orders.eyebrow}</RecapEyebrow>}
      hero={
        <div className="flex items-end gap-3">
          <p className={`${RECAP_BIG} ${RECAP_VIOLET_TEXT} text-[13rem] lg:text-[26rem]`}>
            {slide.orders}
          </p>
          <div className="pb-6 lg:hidden">
            <p className="font-recap-display text-[2rem] font-extrabold leading-none">
              {copy.orders.orders(slide.orders)}
            </p>
            <p className="mt-2 text-[0.9375rem] text-recap-muted">
              <span className="font-semibold text-recap-gold">
                {copy.orders.items(slide.items)}
              </span>
              <br />
              {copy.orders.inside}
            </p>
          </div>
        </div>
      }
    >
      <h2 className={`${RECAP_HEADING} hidden lg:block`}>
        {wide.lead}
        <span className="text-recap-gold">{wide.gold}</span>
        {wide.tail}
      </h2>
      {slide.months && slide.busiestMonth !== null ? (
        <div className={RECAP_CARD}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[0.75rem] text-recap-muted">{copy.orders.busiest}</p>
              <p className="font-recap-display text-[1.25rem] font-extrabold">
                {copy.orders.month(slide.busiestMonth)}
              </p>
            </div>
            <p className="pt-4 text-[0.75rem] font-semibold text-recap-gold">
              {copy.orders.monthOrders(slide.months[slide.busiestMonth] ?? 0)}
            </p>
          </div>
          <div className="mt-4 grid h-[5.5rem] grid-cols-12 items-end gap-1.5">
            {slide.months.map((n, m) => (
              <div
                key={copy.orders.month(m)}
                className="flex h-full flex-col items-center justify-end gap-1.5"
              >
                <div
                  className={`w-[0.1875rem] rounded-full ${m === slide.busiestMonth ? 'bg-recap-gold' : n > 0 ? 'bg-recap-violet' : 'bg-white/25'}`}
                  style={{ height: n > 0 ? `${Math.max(14, (n / most) * 100)}%` : '0.1875rem' }}
                />
                <span className="text-[0.5625rem] text-recap-muted">
                  {copy.orders.monthLetter(m)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </RecapSlideFrame>
  )
}
