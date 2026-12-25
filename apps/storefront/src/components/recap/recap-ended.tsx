import type { RecapContent } from '@/data/recap'
import { RECAP_HEADING, RECAP_MUTED } from '@/lib/recap-classes'

type RecapEndedProps = { copy: RecapContent }

/** Shown for a recap link past its end date (or once the shop turns the app off). */
export default function RecapEnded({ copy }: RecapEndedProps) {
  return (
    <main className="grid min-h-dvh place-items-center bg-linear-to-b from-recap-plum via-recap-night to-recap-ink px-7">
      <div className="flex max-w-[26rem] flex-col gap-4 text-center">
        <h1 className={RECAP_HEADING}>{copy.ended.title}</h1>
        <p className={RECAP_MUTED}>{copy.ended.body}</p>
        <a
          href="/"
          className="mx-auto mt-2 rounded-full bg-linear-to-b from-recap-gold-soft to-recap-gold px-6 py-3 text-[0.9375rem] font-bold text-recap-ink no-underline"
        >
          {copy.ended.shop}
        </a>
      </div>
    </main>
  )
}
