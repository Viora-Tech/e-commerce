import {
  RECAP_EYEBROW,
  RECAP_HEADING,
  RECAP_MUTED,
  RECAP_SLANT_DARK,
  RECAP_SLANT_LIGHT,
} from '@/lib/recap-classes'
import RecapPhoto from './recap-photo'
import RecapSlideFrame from './recap-slide-frame'
import RecapTicket from './recap-ticket'
import type { SlideProps } from './slide-types'

/** The last slide: thank you, the gift card (when there is one), Shop now and Share. */
export default function SlideThanks({ slide, view, copy }: SlideProps<'thanks'>) {
  const { story } = view
  const one = story.kind === 'one'
  const next = story.year + 1
  const t = copy.thanks
  return (
    <RecapSlideFrame
      head={
        <>
          <p className={RECAP_EYEBROW}>
            {story.gift ? (one ? t.giftEyebrowOne : t.giftEyebrow(next)) : t.eyebrow}
          </p>
          <h2 className={RECAP_HEADING}>
            {one ? t.headingOne(story.firstName) : t.heading(story.firstName)}
          </h2>
        </>
      }
      hero={
        <RecapPhoto
          src={slide.image}
          alt=""
          tilt="right"
          className="h-full max-h-[10rem] w-[60%] lg:max-h-[24rem] lg:w-[80%]"
        />
      }
    >
      <p className={RECAP_MUTED}>
        {story.gift ? (one ? t.subOne : t.sub(next)) : t.subNoGift(next)}
      </p>
      {story.gift ? (
        <RecapTicket
          gift={story.gift}
          code={story.code}
          endsOn={story.codeEndsOn}
          oneOrder={one}
          copy={copy}
        />
      ) : null}
      <div className="flex gap-4 px-2 pt-1">
        <a href="/" data-recap-stay className={`${RECAP_SLANT_LIGHT} flex-1`}>
          {t.shop}
          <span aria-hidden>→</span>
        </a>
        <button type="button" data-recap-share className={RECAP_SLANT_DARK}>
          {copy.chrome.share}
        </button>
      </div>
    </RecapSlideFrame>
  )
}
