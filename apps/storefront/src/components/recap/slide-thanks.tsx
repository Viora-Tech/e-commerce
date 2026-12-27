import {
  RECAP_BODY,
  RECAP_HEADING,
  RECAP_MUTED,
  RECAP_PILL_DARK,
  RECAP_PILL_LIGHT,
} from '@/lib/recap-classes'
import { recapDay, recapMoney } from '@/lib/recap-format'
import RecapSlideFrame from './recap-slide-frame'
import RecapTicket from './recap-ticket'
import type { SlideProps } from './slide-types'

/** The last slide: thanks, the gift card (when there is one), Shop now and Share my year. */
export default function SlideThanks({ view, copy }: SlideProps<'thanks'>) {
  const { story } = view
  const t = copy.thanks
  const gift = story.gift
  const offer = gift
    ? gift.kind === 'percent'
      ? t.percent(gift.percent)
      : t.amount(recapMoney(gift.amountPaise))
    : null
  return (
    <RecapSlideFrame
      head={
        <>
          <h2 className={RECAP_HEADING}>
            {story.kind === 'one' ? t.headingOne(story.firstName) : t.heading}
          </h2>
          <p className={RECAP_BODY}>
            {offer ? t.gift(offer, recapDay(story.codeEndsOn, true)) : t.seeYou(story.year + 1)}
          </p>
        </>
      }
      picture={
        gift && offer ? (
          <RecapTicket
            gift={gift}
            offer={offer}
            code={story.code}
            year={story.year}
            storeName={view.storeName}
            copy={copy}
          />
        ) : null
      }
    >
      <div className="flex flex-col gap-3">
        <a href="/" data-recap-stay className={`${RECAP_PILL_LIGHT} w-full`}>
          {t.shop}
        </a>
        <button type="button" data-recap-share className={`${RECAP_PILL_DARK} w-full`}>
          {t.share}
        </button>
        {offer ? <p className={`${RECAP_MUTED} text-center`}>{t.seeYou(story.year + 1)}</p> : null}
      </div>
    </RecapSlideFrame>
  )
}
