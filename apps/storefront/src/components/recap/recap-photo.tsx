import { recapImage } from '@/lib/recap-format'

type RecapPhotoProps = {
  src: string | null
  alt: string
  className?: string
}

/** The product photo with a soft shadow; nothing when the product has no photo. */
export default function RecapPhoto({ src, alt, className = '' }: RecapPhotoProps) {
  if (!src) return null
  return (
    <div className={`relative flex items-center justify-center ${className}`}>
      {/* biome-ignore lint/performance/noImgElement: a product photo of unknown size from the media library, shown once on a private page. */}
      <img
        src={recapImage(src)}
        alt={alt}
        className="relative max-h-full max-w-full object-contain drop-shadow-[0_1.5rem_2rem_rgba(0,0,0,0.6)] motion-safe:animate-recap-in"
      />
    </div>
  )
}
