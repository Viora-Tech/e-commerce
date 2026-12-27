import type { CSSProperties } from 'react'

type RecapBandProps = {
  /** Where the band sits and how big it is (absolute, inside the slide's hero). */
  className?: string
  /** How far the top edge leans right of the bottom edge: the logo's cut. */
  cut?: string
  tone?: 'violet' | 'lilac'
}

const TONES = { violet: 'bg-recap-violet', lilac: 'bg-recap-lilac/80' } as const

/** The slanted violet band behind a photo or a number (Figma "7 · Redesign samples"). */
export default function RecapBand({
  className = '',
  cut = '6.5rem',
  tone = 'violet',
}: RecapBandProps) {
  return (
    <div
      aria-hidden
      className={`pointer-events-none absolute [clip-path:polygon(var(--cut)_0,100%_0,calc(100%-var(--cut))_100%,0_100%)] ${TONES[tone]} ${className}`}
      style={{ '--cut': cut } as CSSProperties}
    />
  )
}
