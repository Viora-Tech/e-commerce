import { RECAP_CHIP, RECAP_GOLD_CHIP, RECAP_HEADING, RECAP_MUTED } from '@/lib/recap-classes'
import { recapDay } from '@/lib/recap-format'
import RecapEyebrow from './recap-eyebrow'
import RecapPhoto from './recap-photo'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** Slide 3: the most-bought product in a ring of light, its brand, name and two chips. */
export default function SlideProduct({ slide, copy }: SlideProps<'product'>) {
  return (
    <RecapSlideFrame
      eyebrow={<RecapEyebrow tone="gold">{copy.product.eyebrow}</RecapEyebrow>}
      hero={
        <div className="relative flex aspect-square h-full max-h-[22rem] items-center justify-center lg:max-h-[34rem]">
          <div
            aria-hidden
            className="absolute inset-[6%] rounded-full border border-recap-gold/25"
          />
          <RecapPhoto src={slide.image} alt={slide.title} className="h-[78%] w-[78%]" />
        </div>
      }
    >
      {slide.vendor ? (
        <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.22em] text-recap-text/70">
          {slide.vendor}
        </p>
      ) : null}
      <h2 className={RECAP_HEADING}>{slide.title}</h2>
      {slide.variantTitle ? <p className={RECAP_MUTED}>{slide.variantTitle}</p> : null}
      <p className={`${RECAP_MUTED} hidden lg:block`}>{copy.product.yourTop}</p>
      <div className="flex flex-wrap gap-2">
        <span className={RECAP_GOLD_CHIP}>{copy.product.bought(slide.units)}</span>
        <span className={RECAP_CHIP}>{copy.product.firstOn(recapDay(slide.firstOn))}</span>
      </div>
    </RecapSlideFrame>
  )
}
