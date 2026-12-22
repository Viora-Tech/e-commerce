import { InViewVideo } from '@commerce/blocks/parts'
import { blocksKitContent as copy } from '../../data/blocks-kit'
import { type SizedImage, sizedCopy } from '../../sized-copy'
import { cx } from '../../slot-types'
import { videoEmbedUrl } from '../../video-url'
import Icon from '../icon'
import VideoEmbed from '../video-embed'

export type KitVideoProps = {
  id?: string | undefined
  /** The video file (desktop) or a YouTube or Vimeo link, and an optional smaller one for phones. */
  src: string
  mobileSrc: string
  /** The still shown until it plays: an image picked in Files. */
  poster: SizedImage | undefined
  /** Fill the box and crop (cover) or show it whole (contain). */
  fit: 'cover' | 'contain'
  /** Shape of the box: a fixed ratio, the video's own, or the height of its group. */
  ratio: '16/9' | '4/5' | '1/1' | 'natural' | 'fill'
  autoplay: boolean
  /** Off: an autoplaying video stops at its end. Absent (saved before): it loops. */
  loop?: boolean | undefined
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

/** The clip's own width at most: its still needs no more. */
const POSTER_WIDTH = 1920
const PLAIN_URL = /^(https?:\/\/|\/(?![/\\]))/

/**
 * A video from Files (a muted autoplay loop for heroes, or with controls), or a YouTube or Vimeo
 * one in its own player.
 */
export default function KitVideo({
  id,
  src,
  mobileSrc,
  poster,
  fit,
  ratio,
  autoplay,
  loop = true,
  controls,
  priority,
  editing,
}: KitVideoProps) {
  // Early returns
  const posterUrl =
    poster?.url && PLAIN_URL.test(poster.url) ? sizedCopy(poster, POSTER_WIDTH) : undefined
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

  if (videoEmbedUrl(src)) {
    return (
      <div data-block-id={id} className={cx(box, 'relative overflow-hidden')}>
        <VideoEmbed
          url={src}
          title={poster?.alt || copy.labels.KitVideo || ''}
          cover={posterUrl}
          autoplay={autoplay}
          loop={autoplay && loop}
          controls={controls}
          editing={editing}
          className="absolute inset-0 size-full border-0"
        />
      </div>
    )
  }

  // Render logic
  const phone = PLAIN_URL.test(mobileSrc) ? mobileSrc : null
  const look = cx(
    'block w-full rounded-(--radius) bg-(--muted)',
    fit === 'contain' ? 'object-contain' : 'object-cover',
    RATIO[ratio] ?? '',
  )
  const sources = (
    <>
      {phone ? <source src={phone} media="(max-width: 749px)" /> : null}
      <source src={src} />
    </>
  )

  // The first hero starts with the page; any other clip loads and plays only once on screen.
  return priority ? (
    <video
      data-block-id={id}
      className={look}
      poster={posterUrl}
      aria-label={poster?.alt || undefined}
      autoPlay={autoplay}
      muted={autoplay}
      loop={autoplay && loop}
      playsInline
      controls={controls}
      preload="auto"
    >
      {sources}
    </video>
  ) : (
    <InViewVideo
      data-block-id={id}
      className={look}
      poster={posterUrl}
      aria-label={poster?.alt || undefined}
      autoplay={autoplay}
      loop={autoplay && loop}
      playsInline
      controls={controls}
    >
      {sources}
    </InViewVideo>
  )
}
