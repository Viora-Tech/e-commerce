import { BlocksSlideVideo } from '@commerce/blocks/parts'
import { BACKDROP_SIZES, type SizedImage, sizedCopy } from '../../sized-copy'
import { asSlot } from '../../slot-types'
import { FILM, GRAIN } from '../blocks-kit/film-styles'
import Picture from '../picture'
import { toneVars } from './blocks-section-tone'

export type SlideAlign = 'left' | 'center' | 'right'

export type BlocksSlideFilmProps = {
  id?: string | undefined
  content: unknown
  image?: SizedImage | undefined
  /** How dark the side the words sit on is, 0 to 90 (per cent). */
  overlay?: number | undefined
  /** Video file links from Files: the main one, and a smaller one for phones. */
  video?: string | undefined
  mobileVideo?: string | undefined
  /** The picture stays under the clip until it plays (always, in the editor). */
  showPoster?: boolean | undefined
  /** That picture is fetched when the slide comes up (any slide but the first). */
  posterLater?: boolean | undefined
  /** The whole clip shows, with nothing over it, rather than filling the slide. */
  whole?: boolean | undefined
  /** The clip plays once, to its end, before the carousel moves on. */
  toEnd?: boolean | undefined
  align?: SlideAlign | undefined
  /** The slide's last block sits at the bottom of the picture. */
  pinLast?: boolean | undefined
  /** The page's main heading when the slide shows none: for search engines and screen readers. */
  hiddenTitle?: string | undefined
  editing?: boolean | undefined
}

/** The clip's own width at most: its first frame needs no more. */
const POSTER_WIDTH = 1920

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
  posterLater,
  whole,
  toEnd,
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

  const entire = src !== '' && whole === true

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
        {entire ? <div className={FILM.wholeGround} /> : null}
        <div className={entire ? 'absolute inset-0' : FILM.drift}>
          {src ? (
            <BlocksSlideVideo
              src={src}
              mobileSrc={link(mobileVideo) || undefined}
              poster={still && (showPoster || editing) ? sizedCopy(image, POSTER_WIDTH) : undefined}
              posterLater={posterLater === true && !editing}
              whole={entire}
              toEnd={toEnd === true}
            />
          ) : still ? (
            <Picture
              image={{ url: still, alt: '', variants: image?.variants }}
              alt=""
              fill
              placeholder={false}
              loading="eager"
              sizes={BACKDROP_SIZES}
              className={FILM.fill}
            />
          ) : null}
          {entire ? null : <div className={FILM.grain} style={{ backgroundImage: GRAIN }} />}
        </div>
        {entire ? null : (
          <div className={`${FILM.scrim[align] ?? FILM.scrim.left} ${FILM.cornerScrim}`} />
        )}
      </div>
      {hiddenTitle ? <h1 className="sr-only">{hiddenTitle}</h1> : null}
      <Content
        className={`${FILM.content} ${FILM.align[align] ?? FILM.align.left}${pinLast ? ` ${FILM.pinLast} ${FILM.pinLastCorner}` : ''}`}
        minEmptyHeight={64}
      />
    </div>
  )
}
