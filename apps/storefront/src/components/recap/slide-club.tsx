import { RECAP_EYEBROW } from '@/lib/recap-classes'
import RecapKeycap from './recap-keycap'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** One-order story, slide 2: who else picked their brand or city, and how many new shoppers joined. */
export default function SlideClub({ slide, view, copy }: SlideProps<'club'>) {
  const { year } = view.story
  return (
    <RecapSlideFrame
      head={
        <>
          <p className={RECAP_EYEBROW}>{copy.club.eyebrowAlone}</p>
          <h2 className="sr-only">{copy.club.wide(slide.newCustomers, view.storeName)}</h2>
          <div className="mt-3 flex w-full flex-col gap-3">
            {slide.brand ? (
              <RecapKeycap
                size="lg"
                value={slide.brand.shoppers.toLocaleString('en-IN')}
                label={copy.club.brandLabel(slide.brand.name)}
              />
            ) : null}
            {slide.city ? (
              <RecapKeycap
                size="lg"
                value={slide.city.orders.toLocaleString('en-IN')}
                label={copy.club.cityLabel(slide.city.name)}
              />
            ) : null}
            <RecapKeycap
              size="lg"
              tone="violet"
              value={slide.newCustomers.toLocaleString('en-IN')}
              label={copy.club.newLabel(view.storeName, year)}
            />
          </div>
        </>
      }
    />
  )
}
