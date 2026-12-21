import type { ReactNode } from 'react'
import { sizedCopy } from '../../sized-copy'
import { videoEmbedUrl as embedUrl } from '../../video-url'
import VideoEmbed from '../video-embed'

/** `heading` is a string in storage, a React node while edited on the canvas. */
type Props = {
  heading: ReactNode
  url: string
  /** `cover`: picked since covers are drawn over YouTube and Vimeo too. */
  poster: { url: string; alt: string; cover?: boolean | undefined }
  empty: string
  /** Absent on sections saved before these were settings. */
  autoplay?: boolean | undefined
  loop?: boolean | undefined
}

// Port of sections/video.liquid: an embedded or self-hosted video at 16:9.
export default function Video({ heading, url, poster, empty, autoplay, loop }: Props) {
  const embed = url ? embedUrl(url) : null
  return (
    <div className="video-section page-width">
      {heading ? <h2 className="video-section__heading section-title">{heading}</h2> : null}
      <div className="video-section__frame">
        {!url ? <p className="text-caption">{empty}</p> : null}
        {embed ? (
          <VideoEmbed
            url={url}
            title={typeof heading === 'string' && heading ? heading : 'Video'}
            // A cover picked before it was drawn over YouTube and Vimeo stays off the store.
            cover={poster.cover ? poster.url : undefined}
            autoplay={autoplay}
            loop={loop}
          />
        ) : null}
        {url && !embed ? (
          <video
            src={url}
            poster={sizedCopy(poster, 1920) || undefined}
            controls
            autoPlay={autoplay}
            muted={autoplay}
            playsInline={autoplay}
            loop={loop}
            preload="metadata"
          />
        ) : null}
      </div>
    </div>
  )
}
