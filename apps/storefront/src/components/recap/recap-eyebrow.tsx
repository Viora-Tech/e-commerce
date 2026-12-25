import type { ReactNode } from 'react'

type RecapEyebrowProps = {
  children: ReactNode
  /** Gold for the gift and "welcome" slides. */
  tone?: 'plain' | 'gold'
}

/** The small caps pill over a slide's words ("THIS YEAR YOU PLACED"). */
export default function RecapEyebrow({ children, tone = 'plain' }: RecapEyebrowProps) {
  const colours =
    tone === 'gold'
      ? 'border-recap-gold/50 text-recap-gold'
      : 'border-white/15 bg-white/5 text-recap-text/80'
  return (
    <p
      className={`inline-flex w-fit items-center rounded-full border px-3 py-1 text-[0.625rem] font-semibold uppercase tracking-[0.22em] lg:text-[0.6875rem] ${colours}`}
    >
      {children}
    </p>
  )
}
