import {
  RECAP_BIG,
  RECAP_CARD,
  RECAP_GOLD_TEXT,
  RECAP_HEADING,
  RECAP_VIOLET_TEXT,
} from '@/lib/recap-classes'
import RecapEyebrow from './recap-eyebrow'
import RecapGlow from './recap-glow'
import RecapSlideFrame from './recap-slide-frame'
import type { SlideProps } from './slide-types'

/** Slide 6: the hour most orders came in, the bucket's name ("Night owl") and 24 hour bars. */
export default function SlideHour({ slide, copy }: SlideProps<'hour'>) {
  const most = Math.max(1, ...slide.hours)
  const words = copy.hour.lines[slide.bucket]
  const night = slide.bucket === 'night' || slide.bucket === 'evening'
  return (
    <RecapSlideFrame
      eyebrow={<RecapEyebrow>{copy.hour.eyebrow}</RecapEyebrow>}
      hero={
        <div className="relative flex h-full w-full items-end justify-center gap-4 pb-6">
          <RecapGlow
            kind="gold"
            className="right-[8%] top-[6%] h-[12rem] w-[12rem] lg:h-[18rem] lg:w-[18rem]"
          />
          <div
            aria-hidden
            className={`absolute right-[14%] top-[10%] size-[7.5rem] rounded-full lg:size-[11rem] ${night ? 'bg-linear-to-br from-[#ffe7b0] to-recap-gold shadow-[inset_-1.75rem_-0.75rem_0_0_rgba(20,12,34,0.95)]' : 'bg-linear-to-br from-[#ffe7b0] to-recap-gold'}`}
          />
          <p className={`${RECAP_BIG} ${RECAP_VIOLET_TEXT} relative text-[11rem] lg:text-[20rem]`}>
            {copy.hour.hourNumber(slide.hour)}
          </p>
          <p className={`${RECAP_BIG} ${RECAP_GOLD_TEXT} relative pb-4 text-[3rem] lg:text-[5rem]`}>
            {copy.hour.amPm(slide.hour)}
          </p>
        </div>
      }
    >
      <h2 className={`${RECAP_HEADING} hidden lg:block`}>{words.line}</h2>
      <p className="text-[1rem] font-medium leading-snug text-recap-text lg:hidden">
        {words.line} {words.tag}
      </p>
      <p className="hidden text-[0.9375rem] text-recap-muted lg:block">{words.tag}</p>
      <div className={RECAP_CARD}>
        <div className="flex h-[3.5rem] items-end gap-[0.1875rem]">
          {slide.hours.map((n, h) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: the 24 hours of a day never move.
              key={h}
              className={`flex-1 rounded-full ${n === 0 ? 'bg-white/20' : h === slide.hour ? 'bg-recap-gold' : 'bg-recap-violet'}`}
              style={{ height: n > 0 ? `${Math.max(16, (n / most) * 100)}%` : '0.1875rem' }}
            />
          ))}
        </div>
        <div className="mt-2 flex justify-between text-[0.5625rem] text-recap-muted">
          {copy.hour.axis.map((a) => (
            <span key={a}>{a}</span>
          ))}
        </div>
      </div>
    </RecapSlideFrame>
  )
}
