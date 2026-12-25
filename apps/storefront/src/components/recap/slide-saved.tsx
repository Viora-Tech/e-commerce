import {
  RECAP_BIG,
  RECAP_CARD,
  RECAP_GOLD_TEXT,
  RECAP_HEADING,
  RECAP_MUTED,
} from '@/lib/recap-classes'
import { recapMoney } from '@/lib/recap-format'
import RecapEyebrow from './recap-eyebrow'
import RecapPhoto from './recap-photo'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** Slide 5: what discounts saved them this year (private page only, never on a share card). */
export default function SlideSaved({ slide, copy }: SlideProps<'saved'>) {
  return (
    <RecapSlideFrame
      glow="gold"
      eyebrow={<RecapEyebrow tone="gold">{copy.saved.eyebrow}</RecapEyebrow>}
      hero={
        <div className="flex h-full w-full flex-col justify-center gap-2">
          <p className={`${RECAP_BIG} ${RECAP_GOLD_TEXT} text-[5.25rem] lg:text-[9rem]`}>
            {recapMoney(slide.savedPaise)}
          </p>
          <p className={`${RECAP_MUTED} lg:hidden`}>{copy.saved.kept}</p>
          <RecapPhoto
            src={slide.image}
            alt=""
            tilt="right"
            className="min-h-0 flex-1 lg:max-h-[22rem]"
          />
        </div>
      }
    >
      <h2 className={`${RECAP_HEADING} hidden lg:block`}>{copy.saved.keptWide}</h2>
      <div className={RECAP_CARD}>
        <div className="flex items-center justify-between">
          <p className="text-[0.875rem] text-recap-text/80">{copy.saved.codes}</p>
          <p className="font-recap-display text-[1.125rem] font-extrabold">
            {recapMoney(slide.discountPaise)}
          </p>
        </div>
        <div className="mt-2 h-[0.1875rem] w-1/2 rounded-full bg-recap-gold" />
        <p className="mt-4 text-[0.6875rem] text-recap-muted">{copy.saved.note}</p>
      </div>
    </RecapSlideFrame>
  )
}
