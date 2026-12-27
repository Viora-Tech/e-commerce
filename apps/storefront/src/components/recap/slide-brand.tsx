import { RECAP_BODY, RECAP_HEADING, RECAP_MUTED } from '@/lib/recap-classes'
import RecapBrandBlocks from './recap-brand-blocks'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** Slide 4: "You were a Pulsar person." and a row of blocks per brand, one block per item. */
export default function SlideBrand({ slide, copy }: SlideProps<'brand'>) {
  const others = slide.brandUnits.slice(1).map((b) => b.name)
  return (
    <RecapSlideFrame
      head={
        <>
          <h2 className={RECAP_HEADING}>{copy.brand.heading(slide.name)}</h2>
          <p className={RECAP_BODY}>{copy.brand.body(slide.unitsFromBrand, slide.items, others)}</p>
        </>
      }
      picture={
        <div className="flex w-full flex-col gap-6">
          <RecapBrandBlocks brands={slide.brandUnits} items={slide.items} copy={copy} />
          <p className={RECAP_MUTED}>{copy.brand.note}</p>
        </div>
      }
    />
  )
}
