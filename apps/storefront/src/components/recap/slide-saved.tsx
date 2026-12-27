import { RECAP_BODY, RECAP_HEADING, RECAP_MUTED } from '@/lib/recap-classes'
import { recapMoney } from '@/lib/recap-format'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/**
 * Slide 5: what discount codes saved them this year (private page only, never on a share card).
 * One total line: the per-item savings in the frame are not recorded.
 */
export default function SlideSaved({ slide, copy }: SlideProps<'saved'>) {
  const amount = recapMoney(slide.savedPaise)
  return (
    <RecapSlideFrame
      head={
        <>
          <h2 className={RECAP_HEADING}>{copy.saved.heading(amount)}</h2>
          <p className={RECAP_BODY}>{copy.saved.body}</p>
        </>
      }
      picture={
        <div className="flex w-full flex-col gap-6">
          <div className="flex flex-col gap-2">
            <p className="flex justify-between font-recap-body text-[0.8125rem]">
              <span className="text-recap-text">{copy.saved.codes}</span>
              <span className="text-recap-lilac">−{recapMoney(slide.discountPaise)}</span>
            </p>
            <div className="h-[0.1875rem] w-full rounded-full bg-recap-bar" />
          </div>
          <p className={RECAP_MUTED}>{copy.saved.note}</p>
        </div>
      }
    />
  )
}
