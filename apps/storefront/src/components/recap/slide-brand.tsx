import {
  RECAP_BIG,
  RECAP_CARD,
  RECAP_CHIP,
  RECAP_GOLD_TEXT,
  RECAP_HEADING,
  RECAP_MUTED,
} from '@/lib/recap-classes'
import RecapEyebrow from './recap-eyebrow'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** Slide 4: the favourite brand in gold over its own outline, brands tried and new to you. */
export default function SlideBrand({ slide, copy }: SlideProps<'brand'>) {
  return (
    <RecapSlideFrame
      eyebrow={<RecapEyebrow>{copy.brand.eyebrow}</RecapEyebrow>}
      hero={
        <div className="relative flex h-full w-full items-center overflow-hidden">
          <p
            aria-hidden
            className={`${RECAP_BIG} absolute -top-2 left-0 whitespace-nowrap text-[6rem] text-transparent [-webkit-text-stroke:0.0625rem_rgba(255,255,255,0.08)] lg:text-[9rem]`}
          >
            {`${slide.name} ${slide.name}`}
          </p>
          <p
            className={`${RECAP_BIG} ${RECAP_GOLD_TEXT} relative break-words text-[5.5rem] lg:text-[8.5rem]`}
          >
            {slide.name}
          </p>
        </div>
      }
    >
      <h2 className={`${RECAP_HEADING} hidden lg:block`}>
        {copy.brand.line(slide.unitsFromBrand, slide.items, slide.name)}
      </h2>
      <p className="text-[1rem] font-medium leading-snug text-recap-text lg:hidden">
        {copy.brand.line(slide.unitsFromBrand, slide.items, slide.name)} {copy.brand.tail}
      </p>
      <p className={`${RECAP_MUTED} hidden lg:block`}>{copy.brand.tail}</p>
      {slide.brands.length > 0 ? (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div className={RECAP_CARD}>
              <p className="font-recap-display text-[2rem] font-black text-recap-gold">
                {slide.brandsTried}
              </p>
              <p className="text-[0.75rem] text-recap-muted">{copy.brand.tried}</p>
            </div>
            <div className={RECAP_CARD}>
              <p className="font-recap-display text-[2rem] font-black text-recap-gold">
                {slide.newToYou}
              </p>
              <p className="text-[0.75rem] text-recap-muted">{copy.brand.newToYou}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {slide.brands.map((b) => (
              <span key={b} className={RECAP_CHIP}>
                {b}
              </span>
            ))}
          </div>
        </>
      ) : null}
    </RecapSlideFrame>
  )
}
