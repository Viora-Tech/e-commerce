import { safeVideoFile, videoEmbedUrl } from '../video-url'

type VideoEmbedProps = {
  /** The merchant's YouTube or Vimeo address. */
  url: string
  title: string
  /** A cover over the player until the shopper presses play; none shows the player's own. */
  cover?: string | undefined
  /** Plays on its own, muted (browsers refuse sound). */
  autoplay?: boolean | undefined
  loop?: boolean | undefined
  /** The player's own controls (the block's "Show controls"); left out keeps the player's default. */
  controls?: boolean | undefined
  /** On the editor's canvas a click picks the block instead of playing the video. */
  editing?: boolean | undefined
  className?: string | undefined
}

const escaped = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * The cover as the frame's own little page: the picture with a play button, linking to the player,
 * which then loads in its place and starts. No script runs and nothing loads from YouTube or Vimeo
 * before the shopper presses play.
 */
const coverPage = (player: string, cover: string, title: string) =>
  `<body style="margin:0;background:#000"><a href="${escaped(player)}" aria-label="${escaped(title)}" style="position:absolute;inset:0;display:block"><img src="${escaped(cover)}" alt="" style="width:100%;height:100%;object-fit:cover"><svg aria-hidden="true" width="64" height="64" viewBox="0 0 64 64" style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%)"><circle cx="32" cy="32" r="32" fill="rgba(0,0,0,.65)"/><path d="M26 20v24l19-12z" fill="#fff"/></svg></a></body>`

/** A YouTube or Vimeo player filling its box (privacy-friendly address, sandboxed). */
export default function VideoEmbed({
  url,
  title,
  cover,
  autoplay = false,
  loop = false,
  controls,
  editing = false,
  className,
}: VideoEmbedProps) {
  // Render logic
  const src = videoEmbedUrl(url, { autoplay, loop, controls })
  if (!src) return null
  const picture = autoplay || !cover ? null : safeVideoFile(cover)
  const player = videoEmbedUrl(url, { autoplay: 'sound', loop, controls }) ?? src

  return (
    <iframe
      src={src}
      srcDoc={picture ? coverPage(player, picture, title) : undefined}
      title={title}
      loading="lazy"
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      allowFullScreen
      sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
      referrerPolicy="strict-origin-when-cross-origin"
      className={className}
      style={editing ? { pointerEvents: 'none' } : undefined}
    />
  )
}
