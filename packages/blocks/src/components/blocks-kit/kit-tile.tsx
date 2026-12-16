import type { ComponentProps, CSSProperties } from 'react'
import { asSlot, safeHref } from '../../slot-types'
import BlocksSlideVideo from '../blocks-theme/blocks-slide-video'
import Picture from '../picture'
import { MOSAIC } from './kit-mosaic-styles'

export type KitTileProps = {
  id?: string | undefined
  /** The words over the picture. */
  content: unknown
  size: 'small' | 'wide' | 'tall' | 'large'
  /** A collection by handle: its page and its picture fill what is left blank below. */
  collection: string
  link: string
  image?: { url?: string; alt?: string } | undefined
  /** Clips that play while the tile is on screen: the main one, and a smaller one for phones. */
  video: string
  mobileVideo: string
  /** Fill the tile, or show the whole picture. */
  fit: 'cover' | 'whole'
  shade: 'dark' | 'light' | 'none'
  /** Words only while the tile is pointed at. */
  onHover: boolean
  /** Headings in the tile grow with the window and go bold. */
  bigTitle: boolean
  /** The collection's picture, looked up as the page loads. */
  resolved?: ComponentProps<typeof Picture>['image'] | null | undefined
}

const PLAIN_URL = /^(https?:\/\/|\/(?![/\\]))[^\s"'<>]*$/
const plain = (url: string | null | undefined) => (url && PLAIN_URL.test(url) ? url : '')
const LIGHT_WORDS = {
  '--foreground': '#ffffff',
  '--muted-foreground': 'rgb(255 255 255 / 0.82)',
  color: '#ffffff',
} as CSSProperties

/** One tile of a Mosaic: a picture or a clip edge to edge, its words at the bottom, one link. */
export default function KitTile({
  id,
  content,
  size,
  collection,
  link,
  image,
  video,
  mobileVideo,
  fit,
  shade,
  onHover,
  bigTitle,
  resolved,
}: KitTileProps) {
  // Render logic
  const Content = asSlot(content)
  const handle = collection.trim()
  const href = safeHref(link) ?? (handle ? safeHref(`/collections/${handle}`) : null)
  const own = plain(image?.url)
  const still = own ? { url: own, alt: image?.alt ?? '' } : resolved
  const clip = plain(video)
  const look = fit === 'whole' ? MOSAIC.whole : MOSAIC.cover
  const box = `${MOSAIC.tile} ${MOSAIC.size[size] ?? ''} ${href ? MOSAIC.linked : ''}`
  const words = [
    MOSAIC.words,
    MOSAIC.shade[shade] ?? '',
    bigTitle ? MOSAIC.bigTitle : '',
    onHover ? MOSAIC.onHover : '',
  ]
    .filter(Boolean)
    .join(' ')
  const body = (
    <>
      <span className={MOSAIC.media}>
        {still ? (
          <Picture
            image={still}
            alt={clip ? '' : (still.alt ?? '')}
            sizes="(min-width: 990px) 50vw, 100vw"
            className={look}
            fill
          />
        ) : null}
        {clip ? <BlocksSlideVideo src={clip} mobileSrc={plain(mobileVideo) || undefined} /> : null}
      </span>
      <Content
        className={words}
        {...(shade === 'dark' ? { style: LIGHT_WORDS } : {})}
        minEmptyHeight={48}
      />
    </>
  )

  return href ? (
    <a data-block-id={id} href={href} data-slot="tile" className={box}>
      {body}
    </a>
  ) : (
    <div data-block-id={id} data-slot="tile" className={box}>
      {body}
    </div>
  )
}
