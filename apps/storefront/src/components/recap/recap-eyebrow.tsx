import type { ReactNode } from 'react'
import { RECAP_EYEBROW } from '@/lib/recap-classes'

type RecapEyebrowProps = {
  children: ReactNode
  /** `filled`: white caps on a violet tag (the intro); `plain`: violet caps. */
  tone?: 'plain' | 'filled'
}

/** The spaced caps line over a slide's words ("MOST-USED GEAR"). */
export default function RecapEyebrow({ children, tone = 'plain' }: RecapEyebrowProps) {
  return tone === 'filled' ? (
    <p className="inline-flex w-fit items-center rounded-[0.25rem] bg-recap-violet px-2.5 py-1 font-recap-label text-[0.8125rem] font-bold uppercase tracking-[0.1em] text-recap-text">
      {children}
    </p>
  ) : (
    <p className={RECAP_EYEBROW}>{children}</p>
  )
}
