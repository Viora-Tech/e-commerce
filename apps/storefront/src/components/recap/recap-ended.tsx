import type { RecapContent } from '@/data/recap'
import { RECAP_HEADING, RECAP_MUTED, RECAP_SLANT_LIGHT } from '@/lib/recap-classes'

type RecapEndedProps = { copy: RecapContent }

/** Shown for a recap link past its end date (or once the shop turns the app off). */
export default function RecapEnded({ copy }: RecapEndedProps) {
  return (
    <main className="grid min-h-dvh place-items-center bg-recap-ink px-6">
      <div className="flex max-w-[26rem] flex-col items-center gap-4 text-center">
        <h1 className={RECAP_HEADING}>{copy.ended.title}</h1>
        <p className={RECAP_MUTED}>{copy.ended.body}</p>
        <a href="/" className={`${RECAP_SLANT_LIGHT} mt-2`}>
          {copy.ended.shop}
        </a>
      </div>
    </main>
  )
}
