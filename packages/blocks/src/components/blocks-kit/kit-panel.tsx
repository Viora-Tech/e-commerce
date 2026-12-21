import type { CSSProperties } from 'react'
import type { SizedImage } from '../../sized-copy'
import { asSlot, safeHref } from '../../slot-types'
import Picture from '../picture'
import { PANELS } from './kit-panels-styles'

export type KitPanelProps = {
  id?: string | undefined
  /** The panel's blocks (a line on top, the heading, a "Shop" line …). */
  content: unknown
  /** The picture filling the panel. */
  image?: SizedImage | undefined
  /** Where the whole panel goes (a collection). */
  link: string
  /** A dark shade from the middle down, so white words read on any picture. */
  shade: boolean
  /** How the blocks sit: at the bottom, or spread from top to bottom. */
  justify: 'end' | 'between'
  /** Space inside the panel's edge and between its blocks (px). */
  padding: number
  gap: number
}

const PLAIN_URL = /^(https?:\/\/|\/(?![/\\]))[^\s"'<>]*$/
/** The open panel, near two thirds of a row on a computer; one below another on a phone. */
const PICTURE_SIZES = '(min-width: 48rem) 62vw, 100vw'
const JUSTIFY = { end: 'justify-end', between: 'justify-between' }
const rem = (px: unknown, fallback: number) =>
  `${Number(((typeof px === 'number' && Number.isFinite(px) ? Math.max(0, Math.min(px, 96)) : fallback) / 16).toFixed(4))}rem`

/**
 * One panel of Expanding panels: a picture filling a dark rounded card, a shade, and its blocks on
 * top in white. The whole panel is one link; its heading turns upright or runs up the side as the
 * row opens and closes it (the row's styles).
 */
export default function KitPanel({
  id,
  content,
  image,
  link,
  shade,
  justify,
  padding,
  gap,
}: KitPanelProps) {
  // Render logic
  const Content = asSlot(content)
  const href = safeHref(link)
  const src = image?.url && PLAIN_URL.test(image.url) ? image.url : null
  const style = { ...PANELS.vars, padding: rem(padding, 24) } as CSSProperties
  const body = (
    <>
      {src ? (
        <Picture
          image={{ url: src, alt: image?.alt ?? '', variants: image?.variants }}
          alt={image?.alt ?? ''}
          fill
          placeholder={false}
          sizes={PICTURE_SIZES}
          className={`${PANELS.picture} ${PANELS.bigPicture}`}
        />
      ) : null}
      {shade ? <span aria-hidden className={`${PANELS.shade} ${PANELS.bigShade}`} /> : null}
      <Content
        className={`relative flex h-full flex-col ${JUSTIFY[justify] ?? JUSTIFY.end}`}
        style={{ gap: rem(gap, 8) }}
        minEmptyHeight={64}
      />
    </>
  )

  return href ? (
    <a
      data-block-id={id}
      href={href}
      className={`${PANELS.panel} ${PANELS.bigPanel}`}
      style={style}
    >
      {body}
    </a>
  ) : (
    <div data-block-id={id} className={`${PANELS.panel} ${PANELS.bigPanel}`} style={style}>
      {body}
    </div>
  )
}
