import { RECAP_BIG, RECAP_CARD, RECAP_HEADING, RECAP_VIOLET_TEXT } from '@/lib/recap-classes'
import RecapEyebrow from './recap-eyebrow'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** One-order story, slide 2: how many new shoppers joined, and who else picked their brand or city. */
export default function SlideClub({ slide, view, copy }: SlideProps<'club'>) {
  const { year } = view.story
  return (
    <RecapSlideFrame
      eyebrow={<RecapEyebrow tone="gold">{copy.club.eyebrow}</RecapEyebrow>}
      hero={
        <div className="flex h-full w-full flex-col justify-center">
          <p className={`${RECAP_BIG} ${RECAP_VIOLET_TEXT} text-[9rem] lg:text-[16rem]`}>
            {slide.newCustomers.toLocaleString('en-IN')}
          </p>
          <p className="mt-3 max-w-[20rem] text-[1rem] font-medium text-recap-text lg:hidden">
            {copy.club.line(view.storeName, year)}
          </p>
          <p className="mt-3 hidden text-[0.9375rem] text-recap-muted lg:block">
            {copy.club.newJoined(year)}
          </p>
        </div>
      }
    >
      <h2 className={`${RECAP_HEADING} hidden lg:block`}>
        {copy.club.wide(slide.newCustomers, view.storeName)}
      </h2>
      {slide.brand ? (
        <div className={`${RECAP_CARD} flex items-center gap-4`}>
          <p className="font-recap-display text-[2rem] font-black text-recap-gold">
            {slide.brand.shoppers}
          </p>
          <p className="text-[0.875rem] leading-snug text-recap-text/85">
            {copy.club.brand(slide.brand.name)}
          </p>
        </div>
      ) : null}
      {slide.city ? (
        <div className={`${RECAP_CARD} flex items-center gap-4`}>
          <p className="font-recap-display text-[2rem] font-black text-recap-gold">
            {slide.city.orders}
          </p>
          <p className="text-[0.875rem] leading-snug text-recap-text/85">
            {copy.club.city(slide.city.name)}
          </p>
        </div>
      ) : null}
    </RecapSlideFrame>
  )
}
