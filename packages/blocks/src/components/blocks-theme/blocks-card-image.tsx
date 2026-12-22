'use client'

import { type PointerEvent, useState } from 'react'
import { blocksCardContent as copy } from '../../data/blocks-theme-card'
import Picture from '../picture'
import ProductImagePlaceholder from '../product-image-placeholder'
import BlocksCardHint from './blocks-card-hint'
import { cardProductOf, useCardScope } from './blocks-card-scope'
import BlocksCardStrip from './blocks-card-strip'
import {
  BOXED,
  CARD_RADIUS,
  CARD_RATIO,
  MEDIA,
  MEDIA_BLEND,
  MEDIA_PLATE,
} from './blocks-card-styles'

export type CardImageHover = 'swap' | 'zoom' | 'none'

type BlocksCardImageProps = {
  /** In the store's page inside the editor: this block's id, so a click or outline finds it. */
  blockId?: string | undefined
  /** In the theme editor (a hint shows outside a card). */
  editing?: boolean | undefined
  /** On hover: the second picture fades in, the picture zooms a little, or nothing. */
  hover?: CardImageHover | undefined
  /** Moving the pointer across the picture steps through the product's pictures. */
  scrub?: boolean | undefined
  /** `strip`: pictures slide past like film, with dots always on show. `dots`: they swap in place. */
  scrubLook?: 'dots' | 'strip' | undefined
  /** White photo backgrounds blended into the card's panel. */
  blend?: boolean | undefined
  /** A small whole picture on a white plate, for a card laid out as a row. */
  plate?: boolean | undefined
  /** A hairline round it. */
  outline?: boolean | undefined
}

/** The pointer's share of the box's width as a picture index. */
const indexAt = (event: PointerEvent<HTMLElement>, count: number) => {
  const box = event.currentTarget.getBoundingClientRect()
  const share = box.width > 0 ? (event.clientX - box.left) / box.width : 0
  return Math.min(count - 1, Math.max(0, Math.floor(share * count)))
}

/**
 * The card's picture (Horizon's card gallery): the product's first picture in the card's shape,
 * the second fading in on hover, or, with Scrub on, the picture under the pointer's position. It
 * links to the product too, out of the tab order (the title is the link to tab to).
 */
export default function BlocksCardImage({
  blockId,
  editing = false,
  hover = 'swap',
  scrub = false,
  scrubLook = 'dots',
  blend = false,
  plate = false,
  outline = false,
}: BlocksCardImageProps) {
  // Hooks
  const scope = useCardScope()
  const [index, setIndex] = useState(0)

  // Event handlers
  const handleMove = (event: PointerEvent<HTMLElement>) => {
    const count = scope.product?.images.length ?? 0
    if (count > 1) setIndex(indexAt(event, count))
  }
  const handleLeave = () => setIndex(0)

  // Early returns
  if (!scope.inCard) return editing ? <BlocksCardHint text={copy.hints.outsideCard} /> : null
  const product = cardProductOf(scope)
  if (!product) return null

  // Render logic
  const box = `${MEDIA.box} ${CARD_RATIO[scope.ratio] ?? CARD_RATIO.square} ${CARD_RADIUS[scope.radius] ?? ''} ${hover === 'zoom' ? MEDIA.zoom : ''}${blend ? ` ${MEDIA_BLEND}` : ''}${plate ? ` ${MEDIA_PLATE}` : ''}${outline ? ` ${MEDIA.line}` : ''}${scope.boxed ? ` ${BOXED.media}` : ''}`
  if (product === 'sample') {
    return (
      <div data-card-media="" data-block-id={blockId} className={box}>
        <div className={MEDIA.placeholder}>
          <ProductImagePlaceholder />
        </div>
      </div>
    )
  }
  const images = product.images.filter((i) => !i.contentType?.startsWith('video/'))
  const scrubbing = scrub && images.length > 1
  const first = images[scrubbing ? index : 0]
  if (scrubbing && scrubLook === 'strip')
    return (
      <BlocksCardStrip
        blockId={blockId}
        href={`/products/${product.handle}`}
        images={images}
        title={product.title}
        sizes={scope.sizes}
        className={box}
        placeholder={!blend}
        boxed={scope.boxed}
      />
    )
  const second = !scrubbing && hover === 'swap' ? images[1] : undefined

  return (
    <a
      href={`/products/${product.handle}`}
      data-card-media=""
      data-block-id={blockId}
      tabIndex={-1}
      className={box}
      onPointerMove={scrubbing ? handleMove : undefined}
      onPointerLeave={scrubbing ? handleLeave : undefined}
    >
      {first ? (
        <Picture image={first} alt={first.alt || product.title} sizes={scope.sizes} fill />
      ) : (
        <span className={MEDIA.placeholder}>
          <ProductImagePlaceholder />
        </span>
      )}
      {second ? (
        <span className={`absolute inset-0 ${MEDIA.second}`}>
          <Picture image={second} alt="" sizes={scope.sizes} fill ariaHidden hoverOnly />
        </span>
      ) : null}
      {scrubbing ? (
        <span className={MEDIA.dots}>
          {images.map((image, i) => (
            <span key={image.url} className={i === index ? MEDIA.dotOn : MEDIA.dot} />
          ))}
        </span>
      ) : null}
    </a>
  )
}
