'use client'

import { type PointerEvent, useState } from 'react'
import type { MediaImage } from '../../types'
import Picture from '../picture'
import { BOXED, STRIP } from './blocks-card-styles'

type BlocksCardStripProps = {
  /** In the store's page inside the editor: this block's id, so a click or outline finds it. */
  blockId?: string | undefined
  href: string
  /** The cover first, then the pictures the pointer steps through. */
  images: MediaImage[]
  title: string
  sizes: string
  /** The picture box's own classes (shape, corners, panel). */
  className: string
  /** Off when the photos blend into the panel: a blur behind them would show through. */
  placeholder: boolean
  /** The card sits in a box, whose button slides up over the picture's foot. */
  boxed?: boolean | undefined
}

/** The picture under the pointer: the box is split into one zone per picture after the cover. */
const zoneOf = (event: PointerEvent<HTMLElement>, zones: number) => {
  const box = event.currentTarget.getBoundingClientRect()
  const share = box.width > 0 ? (event.clientX - box.left) / box.width : 0
  return 1 + Math.min(zones - 1, Math.max(0, Math.floor(share * zones)))
}

/**
 * A card's pictures as a film strip: the cover at rest, and the next ones sliding in a whole step
 * at a time as the pointer moves across, back to the cover when it leaves. Dots on a dark pill say
 * how many there are. A finger does not scrub (it scrolls the page or opens the product), and the
 * other pictures load only once a pointer arrives.
 */
export default function BlocksCardStrip({
  blockId,
  href,
  images,
  title,
  sizes,
  className,
  placeholder,
  boxed = false,
}: BlocksCardStripProps) {
  // Hooks
  const [entered, setEntered] = useState(false)
  const [index, setIndex] = useState(0)

  // Event handlers
  const handleEnter = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType !== 'touch') setEntered(true)
  }
  const handleMove = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType !== 'touch' && entered) setIndex(zoneOf(event, images.length - 1))
  }
  const handleLeave = () => setIndex(0)

  // Render logic
  const drawn = entered ? images : images.slice(0, 1)

  return (
    <a
      href={href}
      data-card-media=""
      data-block-id={blockId}
      tabIndex={-1}
      // Above the title's link, which stretches over the card: the strip answers the pointer.
      className={`${className} z-[2]`}
      onPointerEnter={handleEnter}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
    >
      {drawn.map((image, i) => (
        <span
          key={image.url}
          className={STRIP.frame}
          style={{ transform: `translate3d(${(i - index) * 100}%, 0, 0)` }}
        >
          <Picture
            image={image}
            alt={i === 0 ? image.alt || title : ''}
            sizes={sizes}
            fill
            placeholder={placeholder}
            ariaHidden={i > 0 || undefined}
          />
        </span>
      ))}
      {images.length > 2 ? (
        <span className={boxed ? `${STRIP.pill} ${BOXED.pill}` : STRIP.pill} aria-hidden="true">
          {images.slice(1).map((image, i) => (
            <span key={image.url} className={i + 1 === index ? STRIP.dotOn : STRIP.dot} />
          ))}
        </span>
      ) : null}
    </a>
  )
}
