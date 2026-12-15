import { blocksKitContent as copy } from '../../data/blocks-kit'
import { cx } from '../../slot-types'
import Icon from '../icon'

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
  /** In the theme editor: without a file it shows its poster, or an empty frame to pick one. */
  editing?: boolean | undefined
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
  editing,
}: KitVideoProps) {
  // Early returns
  const posterUrl = poster?.url && PLAIN_URL.test(poster.url) ? poster.url : undefined
  const box = cx('block w-full rounded-(--radius) bg-(--muted)', RATIO[ratio] || 'aspect-video')
  if (!PLAIN_URL.test(src)) {
    if (!editing) return null
    return posterUrl ? (
      <img data-block-id={id} src={posterUrl} alt="" className={cx(box, 'object-cover')} />
    ) : (
      <div
        data-block-id={id}
        className={cx(
          box,
          'flex flex-col items-center justify-center gap-2 text-(--muted-foreground)',
        )}
      >
        <Icon name="play" size={28} />
        <span className="text-sm">{copy.video.empty}</span>
      </div>
    )
  }

  // Render logic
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
