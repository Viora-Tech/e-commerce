import { RECAP_BODY, RECAP_EYEBROW, RECAP_HEADING, RECAP_MUTED } from '@/lib/recap-classes'
import RecapGlow from './recap-glow'
import RecapPhoto from './recap-photo'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** Slide 3, "Your pick": the most-bought product, the only photo in the story, on a violet glow. */
export default function SlideProduct({ slide, copy }: SlideProps<'product'>) {
  return (
    <RecapSlideFrame
      head={
        <>
          <p className={RECAP_EYEBROW}>{copy.product.eyebrow}</p>
          <h2 className={`${RECAP_HEADING} line-clamp-3`}>{slide.title}</h2>
          {slide.variantTitle ? <p className={RECAP_MUTED}>{slide.variantTitle}</p> : null}
        </>
      }
      picture={
        <div className="relative flex h-full min-h-[12rem] w-full items-center justify-center">
          <RecapGlow className="inset-[-10%]" />
          <RecapPhoto src={slide.image} alt={slide.title} className="h-[78%] w-[78%]" />
        </div>
      }
    >
      <p className={RECAP_BODY}>{copy.product.body(slide.units)}</p>
    </RecapSlideFrame>
  )
}
