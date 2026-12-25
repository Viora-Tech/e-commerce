import { recapImage } from '@/lib/recap-format'

type RecapPhotoProps = {
  src: string | null
  alt: string
  /** Turned a little, as the hero photos in the design. */
  tilt?: 'left' | 'right' | 'none'
  className?: string
}

const TILTS = { left: '-rotate-[14deg]', right: 'rotate-[12deg]', none: '' } as const

/** A product photo floating over a gold contact shadow; nothing when the product has no photo. */
export default function RecapPhoto({ src, alt, tilt = 'none', className = '' }: RecapPhotoProps) {
  if (!src) return null
  return (
    <div className={`relative flex items-center justify-center ${className}`}>
      <div
        aria-hidden
        className="absolute bottom-[4%] left-1/2 h-[12%] w-[70%] -translate-x-1/2 rounded-[50%] bg-[radial-gradient(closest-side,rgba(240,198,116,0.55),transparent)] blur-md"
      />
      {/* biome-ignore lint/performance/noImgElement: a product photo of unknown size from the media library, shown once on a private page. */}
      <img
        src={recapImage(src)}
        alt={alt}
        className={`relative max-h-full max-w-full object-contain drop-shadow-[0_1.75rem_2.75rem_rgba(8,3,15,0.55)] motion-safe:animate-recap-in ${TILTS[tilt]}`}
      />
    </div>
  )
}
