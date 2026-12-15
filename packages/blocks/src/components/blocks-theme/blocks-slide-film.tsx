import { asSlot } from '../../slot-types'
import { FILM, GRAIN } from '../blocks-kit/film-styles'
import { toneVars } from './blocks-section-tone'
import BlocksSlideVideo from './blocks-slide-video'

export type SlideAlign = 'left' | 'center' | 'right'

export type BlocksSlideFilmProps = {
  id?: string | undefined
  content: unknown
  image?: { url?: string | undefined; alt?: string | undefined } | undefined
  /** How dark the side the words sit on is, 0 to 90 (per cent). */
  overlay?: number | undefined
  /** Video file links from Files: the main one, and a smaller one for phones. */
  video?: string | undefined
  mobileVideo?: string | undefined
  /** The picture stays under the clip until it plays (always, in the editor). */
  showPoster?: boolean | undefined
  align?: SlideAlign | undefined
  /** The slide's last block sits at the bottom of the picture. */
  pinLast?: boolean | undefined
  /** The page's main heading when the slide shows none: for search engines and screen readers. */
  hiddenTitle?: string | undefined
  editing?: boolean | undefined
}

const link = (value: string | undefined) => {
  const v = value?.trim() ?? ''
  return /^(https?:\/\/|\/(?![/\\]))/i.test(v) ? v : ''
}

/**
 * A slide that is a film edge to edge: a clip (or a picture) with a soft shade on the words' side,
 * a touch of the accent colour and fine grain, and its blocks over it in white.
 */
export default function BlocksSlideFilm({
  id,
  content,
  image,
  overlay = 45,
  video,
  mobileVideo,
  showPoster = false,
  align = 'left',
  pinLast = false,
  hiddenTitle,
  editing = false,
}: BlocksSlideFilmProps) {
  // Render logic
  const Content = asSlot(content)
  const src = link(video)
  const still = link(image?.url)
  const shade = Math.max(0, Math.min(overlay, 90)) / 100

  return (
    <div
      data-block-id={id}
      data-slot="slide"
      // An imported theme's reveal script leaves the headings in here alone.
      data-heading-no-mask=""
      className={FILM.slide}
      style={{ ...toneVars('media'), '--film-shade': shade } as React.CSSProperties}
    >
      <div className={FILM.media} aria-hidden="true">
        <div className={FILM.drift}>
          {src ? (
            <BlocksSlideVideo
              src={src}
              mobileSrc={link(mobileVideo) || undefined}
              poster={still && (showPoster || editing) ? still : undefined}
            />
          ) : still ? (
            <img src={still} alt="" className={FILM.fill} />
          ) : null}
          <div className={FILM.grain} style={{ backgroundImage: GRAIN }} />
        </div>
        <div className={FILM.scrim[align] ?? FILM.scrim.left} />
      </div>
      {hiddenTitle ? <h1 className="sr-only">{hiddenTitle}</h1> : null}
      <Content
        className={`${FILM.content} ${FILM.align[align] ?? FILM.align.left}${pinLast ? ` ${FILM.pinLast}` : ''}`}
        minEmptyHeight={64}
      />
    </div>
  )
}
