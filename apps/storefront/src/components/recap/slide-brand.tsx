import {
  RECAP_BIG,
  RECAP_EYEBROW,
  RECAP_MUTED,
  RECAP_TAG,
  RECAP_TAG_DARK,
  RECAP_TITLE,
} from '@/lib/recap-classes'
import RecapBand from './recap-band'
import RecapKeycap from './recap-keycap'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** Slide 4: the favourite brand in big caps over a violet band, two keycap stats and the brand tags. */
export default function SlideBrand({ slide, copy }: SlideProps<'brand'>) {
  const many = slide.brands.length > 0
  return (
    <RecapSlideFrame
      head={
        <>
          <p className={RECAP_EYEBROW}>{copy.brand.eyebrow}</p>
          <h2 className={`${RECAP_TITLE} uppercase`}>{slide.name}</h2>
          <p className="sr-only">
            {copy.brand.line(slide.unitsFromBrand, slide.items, slide.name)}
          </p>
        </>
      }
      hero={
        <div className="relative h-full min-h-[10rem] w-full overflow-hidden">
          <RecapBand className="inset-y-[18%] right-0 left-0 lg:left-[8%]" cut="6rem" />
          <p
            aria-hidden
            className={`${RECAP_BIG} absolute top-1/2 left-0 -translate-y-1/2 whitespace-nowrap text-[7rem] uppercase text-recap-ink/25 lg:text-[11rem]`}
          >
            {`${slide.name} ${slide.name}`}
          </p>
        </div>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <RecapKeycap
          value={copy.brand.of(slide.unitsFromBrand, slide.items)}
          label={copy.brand.fromLabel(slide.name)}
        />
        {many ? <RecapKeycap value={slide.brandsTried} label={copy.brand.tried} /> : null}
      </div>
      {many ? (
        <div className="flex flex-wrap gap-2">
          {slide.brands.map((b, i) => (
            <span key={b} className={i === 0 ? RECAP_TAG : RECAP_TAG_DARK}>
              {b}
            </span>
          ))}
        </div>
      ) : null}
      <p className={RECAP_MUTED}>{many ? copy.brand.newLine(slide.newToYou) : copy.brand.tail}</p>
    </RecapSlideFrame>
  )
}
