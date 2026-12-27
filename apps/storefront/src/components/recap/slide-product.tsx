import { RECAP_EYEBROW, RECAP_MUTED, RECAP_TAG, RECAP_TITLE } from '@/lib/recap-classes'
import { recapMonth } from '@/lib/recap-format'
import RecapBand from './recap-band'
import RecapGlow from './recap-glow'
import RecapKeycap from './recap-keycap'
import RecapPhoto from './recap-photo'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** Slide 3: the most-bought product big over a violet band, its brand tag and two keycap stats. */
export default function SlideProduct({ slide, copy }: SlideProps<'product'>) {
  return (
    <RecapSlideFrame
      glow
      head={
        <>
          <p className={RECAP_EYEBROW}>{copy.product.eyebrow}</p>
          <h2 className={`${RECAP_TITLE} line-clamp-3`}>{slide.title}</h2>
          {slide.variantTitle ? <p className={RECAP_MUTED}>{slide.variantTitle}</p> : null}
        </>
      }
      hero={
        <div className="relative h-full min-h-[14rem] w-full">
          <RecapBand
            className="top-[28%] right-[1.5rem] bottom-[12%] left-[1.5rem]"
            cut="5.25rem"
          />
          <RecapGlow kind="cyan" className="right-[18%] bottom-[6%] left-[18%] h-[2.5rem]" />
          <RecapPhoto
            src={slide.image}
            alt={slide.title}
            tilt="right"
            className="absolute inset-x-[8%] top-0 bottom-0"
          />
        </div>
      }
    >
      {slide.vendor ? <p className={RECAP_TAG}>{slide.vendor}</p> : null}
      <div className="grid grid-cols-3 gap-3">
        <RecapKeycap value={`×${slide.units}`} label={copy.product.boughtLabel} />
        <RecapKeycap
          value={recapMonth(slide.firstOn.slice(0, 7)).short}
          label={copy.product.firstLabel}
          tone="violet"
        />
      </div>
      <p className={RECAP_MUTED}>{copy.product.goTo(slide.units)}</p>
    </RecapSlideFrame>
  )
}
