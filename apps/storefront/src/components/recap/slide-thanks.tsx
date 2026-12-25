import { RECAP_HEADING, RECAP_MUTED } from '@/lib/recap-classes'
import RecapEyebrow from './recap-eyebrow'
import RecapPhoto from './recap-photo'
import RecapSlideFrame from './recap-slide-frame'
import RecapTicket from './recap-ticket'
import type { SlideProps } from './slide-types'

/** The last slide: thank you, the gift ticket (when there is one), Shop now and Share. */
export default function SlideThanks({ slide, view, copy }: SlideProps<'thanks'>) {
  const { story } = view
  const one = story.kind === 'one'
  const next = story.year + 1
  const t = copy.thanks
  return (
    <RecapSlideFrame
      glow="gold"
      eyebrow={
        story.gift ? (
          <RecapEyebrow tone="gold">{one ? t.giftEyebrowOne : t.giftEyebrow(next)}</RecapEyebrow>
        ) : null
      }
      hero={
        <div className="flex h-full w-full flex-col justify-center gap-3">
          <h2 className={RECAP_HEADING}>
            {one ? t.headingOne(story.firstName) : t.heading(story.firstName)}
          </h2>
          <p className={RECAP_MUTED}>
            {story.gift ? (one ? t.subOne : t.sub(next)) : t.subNoGift(next)}
          </p>
          <RecapPhoto
            src={slide.image}
            alt=""
            tilt="right"
            className="hidden min-h-0 flex-1 lg:flex lg:max-h-[24rem]"
          />
        </div>
      }
    >
      {story.gift ? (
        <RecapTicket
          gift={story.gift}
          code={story.code}
          endsOn={story.codeEndsOn}
          oneOrder={one}
          copy={copy}
        />
      ) : null}
      <div className="flex gap-3">
        <a
          href="/"
          data-recap-stay
          className="inline-flex flex-1 items-center justify-between gap-3 rounded-full bg-linear-to-b from-recap-gold-soft to-recap-gold py-1.5 pl-5 pr-1.5 text-[0.9375rem] font-bold text-recap-ink no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-recap-gold"
        >
          {t.shop}
          <span
            aria-hidden
            className="grid size-8 place-items-center rounded-full bg-recap-ink text-recap-gold"
          >
            →
          </span>
        </a>
        <button
          type="button"
          data-recap-share
          className="rounded-full border border-white/16 bg-white/5 px-5 text-[0.9375rem] font-semibold text-recap-text focus-visible:outline-2 focus-visible:outline-recap-gold"
        >
          {copy.chrome.share}
        </button>
      </div>
    </RecapSlideFrame>
  )
}
