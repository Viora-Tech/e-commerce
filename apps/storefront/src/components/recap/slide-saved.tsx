import { RECAP_BIG, RECAP_EYEBROW, RECAP_LABEL, RECAP_MUTED } from '@/lib/recap-classes'
import { recapMoney } from '@/lib/recap-format'
import RecapBand from './recap-band'
import RecapKeycap from './recap-keycap'
import RecapPhoto from './recap-photo'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** Slide 5: what discounts saved them this year (private page only, never on a share card). */
export default function SlideSaved({ slide, copy }: SlideProps<'saved'>) {
  return (
    <RecapSlideFrame
      head={
        <>
          <p className={RECAP_EYEBROW}>{copy.saved.eyebrow}</p>
          <h2 className={`${RECAP_BIG} text-[4.5rem] lg:text-[8rem]`}>
            {recapMoney(slide.savedPaise)}
          </h2>
          <p className="sr-only">{copy.saved.kept}</p>
        </>
      }
      hero={
        <div className="relative h-full min-h-[12rem] w-full">
          <RecapBand className="right-0 bottom-[6%] left-[16%] h-[42%]" cut="4.5rem" />
          <RecapPhoto
            src={slide.image}
            alt=""
            tilt="right"
            className="absolute top-0 right-0 bottom-[6%] left-[24%] lg:left-[12%]"
          />
        </div>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <RecapKeycap
          value={recapMoney(slide.discountPaise)}
          label={copy.saved.codes}
          tone="violet"
        />
      </div>
      <p className={RECAP_MUTED}>{copy.saved.keptWide}</p>
      <p className={RECAP_LABEL}>{copy.saved.note}</p>
    </RecapSlideFrame>
  )
}
