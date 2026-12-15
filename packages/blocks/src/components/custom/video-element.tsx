import { customSectionsContent as copy } from '../../data/custom-sections'
import { safeVideoFile, videoEmbedUrl } from '../../video-url'
import VideoEmbed from '../video-embed'
import ElementBox from './element-box'

export type VideoElementProps = {
  url: string
  /** `cover`: picked since covers are drawn over YouTube and Vimeo too. */
  poster: { url: string; alt: string; cover?: boolean | undefined }
  title: string
  /** Absent on videos saved before these were settings: they wait for a press, as they did. */
  autoplay?: boolean | undefined
  loop?: boolean | undefined
  style: unknown
}

/**
 * A YouTube or Vimeo video (privacy-friendly embed, sandboxed) or a video
 * file, in a 16:9 box reserved before it loads.
 */
export default function VideoElement({
  url,
  poster,
  title,
  autoplay,
  loop,
  style,
}: VideoElementProps) {
  // Render logic
  const embed = url ? videoEmbedUrl(url) : null
  const file = url && !embed ? safeVideoFile(url) : null

  return (
    <ElementBox look={style} className="custom-video w-full">
      <div className="relative aspect-video w-full overflow-hidden bg-[var(--color-surface)]">
        {embed ? (
          <VideoEmbed
            url={url}
            title={title || copy.labels.VideoPlayer}
            // A cover picked before it was drawn over YouTube and Vimeo stays off the store.
            cover={poster?.cover ? poster.url : undefined}
            autoplay={autoplay}
            loop={loop}
            className="absolute inset-0 size-full border-0"
          />
        ) : null}
        {file ? (
          <video
            src={file}
            poster={poster?.url || undefined}
            controls
            autoPlay={autoplay}
            muted={autoplay}
            playsInline={autoplay}
            loop={loop}
            preload="metadata"
            className="absolute inset-0 size-full object-cover"
          />
        ) : null}
        {!embed && !file ? (
          <p className="absolute inset-0 m-0 flex items-center justify-center text-sm text-[var(--color-muted)]">
            {copy.empty.video}
          </p>
        ) : null}
      </div>
    </ElementBox>
  )
}
