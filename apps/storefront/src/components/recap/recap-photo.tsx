import { recapImage } from '@/lib/recap-format'

type RecapPhotoProps = {
  src: string | null
  alt: string
  /** Turned a little, as the hero photos in the design. */
  tilt?: 'left' | 'right' | 'none'
  className?: string
}

const TILTS = { left: '-rotate-[8deg]', right: 'rotate-[8deg]', none: '' } as const

/** A big cut-out product photo with a deep drop shadow; nothing when the product has no photo. */
export default function RecapPhoto({ src, alt, tilt = 'none', className = '' }: RecapPhotoProps) {
  if (!src) return null
  return (
    <div className={`relative flex items-center justify-center ${className}`}>
      {/* biome-ignore lint/performance/noImgElement: a product photo of unknown size from the media library, shown once on a private page. */}
      <img
        src={recapImage(src)}
        alt={alt}
        className={`relative max-h-full max-w-full object-contain drop-shadow-[0_1.5rem_2.25rem_rgba(0,0,0,0.7)] motion-safe:animate-recap-in ${TILTS[tilt]}`}
      />
    </div>
  )
}
