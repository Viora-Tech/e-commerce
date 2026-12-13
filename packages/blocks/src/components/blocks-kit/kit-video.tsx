import { cx } from '../../slot-types'

export type KitVideoProps = {
  id?: string | undefined
  /** The video file (desktop), and an optional smaller one for phones. */
  src: string
  mobileSrc: string
  /** The still shown until it plays: an image picked in Files. */
  poster: { url?: string | undefined; alt?: string | undefined } | undefined
  /** Fill the box and crop (cover) or show it whole (contain). */
  fit: 'cover' | 'contain'
  /** Shape of the box: a fixed ratio, the video's own, or the height of its group. */
  ratio: '16/9' | '4/5' | '1/1' | 'natural' | 'fill'
  autoplay: boolean
  controls: boolean
  /** The page's main picture (a first hero): loads at once. */
  priority: boolean
}

const RATIO: Record<KitVideoProps['ratio'], string> = {
  '16/9': 'aspect-video',
  '4/5': 'aspect-[4/5]',
  '1/1': 'aspect-square',
  natural: '',
  fill: 'h-full',
}

const PLAIN_URL = /^(https?:\/\/|\/(?![/\\]))/

/** A self-hosted video (from Files): muted autoplay loop for heroes, or with controls. */
export default function KitVideo({
  id,
  src,
  mobileSrc,
  poster,
  fit,
  ratio,
  autoplay,
  controls,
  priority,
}: KitVideoProps) {
  // Early returns
  if (!PLAIN_URL.test(src)) return null

  // Render logic
  const posterUrl = poster?.url && PLAIN_URL.test(poster.url) ? poster.url : undefined
  const phone = PLAIN_URL.test(mobileSrc) ? mobileSrc : null

  return (
    <video
      data-block-id={id}
      className={cx(
        'block w-full rounded-(--radius) bg-(--muted)',
        fit === 'contain' ? 'object-contain' : 'object-cover',
        RATIO[ratio] ?? '',
      )}
      poster={posterUrl}
      aria-label={poster?.alt || undefined}
      autoPlay={autoplay}
      muted={autoplay}
      loop={autoplay}
      playsInline
      controls={controls}
      preload={priority ? 'auto' : 'metadata'}
    >
      {phone ? <source src={phone} media="(max-width: 749px)" /> : null}
      <source src={src} />
    </video>
  )
}
