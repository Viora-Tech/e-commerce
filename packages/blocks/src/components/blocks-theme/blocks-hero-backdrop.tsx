import { BACKDROP_SIZES, type SizedImage } from '../../sized-copy'
import Picture from '../picture'

export type BlocksHeroBackdropProps = {
  image?: SizedImage | undefined
  /** A video file link (MP4 or WebM); plays muted on a loop over the image. */
  video?: string | undefined
  /** How dark the overlay over the picture is, 0 to 90 (per cent). */
  overlay?: number | undefined
  /** Load the picture as it nears the screen (a section further down the page). */
  lazy?: boolean | undefined
}

/** A plain web link for the video; anything else is dropped. */
const videoSrc = (value: string | undefined) => {
  const v = value?.trim() ?? ''
  return /^https?:\/\//i.test(v) || /^\/(?![/\\])/.test(v) ? v : ''
}

/** Whether the hero has a picture behind its content (it then paints light text). */
export const hasHeroMedia = (p: BlocksHeroBackdropProps) =>
  Boolean(p.image?.url?.trim() || videoSrc(p.video))

/**
 * A hero's background: the image, the video over it (muted, looping, never on reduced motion's
 * account a sound), and a dark overlay so the words read. Nothing without a picture.
 */
export default function BlocksHeroBackdrop({
  image,
  video,
  overlay,
  lazy,
}: BlocksHeroBackdropProps) {
  // Render logic
  const src = videoSrc(video)
  const url = image?.url?.trim() ?? ''
  if (!url && !src) return null
  const opacity = Math.max(0, Math.min(typeof overlay === 'number' ? overlay : 40, 90)) / 100
  // The editor asks for alt text "read out by screen readers": with some, the picture is read;
  // without, it stays decorative.
  const alt = image?.alt?.trim() ?? ''

  return (
    <div className="absolute inset-0 overflow-hidden">
      {url ? (
        <Picture
          image={{ url, alt, variants: image?.variants }}
          alt={alt}
          ariaHidden={alt ? undefined : true}
          fill
          placeholder={false}
          loading={lazy ? 'lazy' : 'eager'}
          sizes={BACKDROP_SIZES}
          className="size-full object-cover"
        />
      ) : null}
      {src ? (
        <video
          src={src}
          // No `poster`: the picture is right under it, and a second address would load it twice.
          autoPlay
          muted
          loop
          playsInline
          aria-hidden
          className="absolute inset-0 size-full object-cover motion-reduce:hidden"
        />
      ) : null}
      <div aria-hidden className="absolute inset-0 bg-black" style={{ opacity }} />
    </div>
  )
}
