'use client'

import { useEffect, useRef, useState } from 'react'
import { blocksProductContent as copy } from '../../data/blocks-theme-product'
import type { MediaImage } from '../../types'
import Icon from '../icon'
import Picture from '../picture'
import ProductImagePlaceholder from '../product-image-placeholder'
import BlocksNoProductHint from './blocks-no-product-hint'
import BlocksPdpGalleryLit from './blocks-pdp-gallery-lit'
import BlocksPdpRail from './blocks-pdp-rail'
import { FRAME, GALLERY } from './blocks-pdp-styles'
import BlocksPdpZoom from './blocks-pdp-zoom'
import { useProductScope } from './blocks-product-scope'

export type GalleryLayout = 'thumbnails' | 'stacked'
export type GalleryRatio = keyof typeof GALLERY.ratio

type BlocksPdpGalleryProps = {
  layout?: GalleryLayout | undefined
  ratio?: GalleryRatio | undefined
  zoom?: boolean | undefined
  /** Whole pictures inside a hairline, thumbnails between arrows, arrows on hover. */
  framed?: boolean | undefined
  /** One picture at a time on a stage with a light of the accent behind it. */
  lit?: boolean | undefined
  lens?: boolean | undefined
  editing?: boolean | undefined
}

const SIZES = '(min-width: 64rem) 50vw, 100vw'
const isVideo = (img: MediaImage) => img.contentType?.startsWith('video/') ?? false

/**
 * The product's pictures (the picked variant's first): one row that a phone swipes and that
 * snaps, thumbnails under it to jump, and a click to zoom. Stacked shows every picture in a
 * two-column grid on a computer and keeps the swipe row on a phone.
 */
export default function BlocksPdpGallery({
  layout = 'thumbnails',
  ratio = 'square',
  zoom = true,
  framed = false,
  lit = false,
  lens = false,
  editing = false,
}: BlocksPdpGalleryProps) {
  // Hooks
  const { product, images, slide, setSlide } = useProductScope()
  const track = useRef<HTMLDivElement>(null)
  const [zoomed, setZoomed] = useState<number | null>(null)

  // Follow the picked picture (a thumbnail, a variant with its own pictures).
  useEffect(() => {
    const box = track.current
    const target = box?.children[slide] as HTMLElement | undefined
    if (box && target)
      box.scrollTo({ left: target.offsetLeft - box.offsetLeft, behavior: 'smooth' })
  }, [slide])

  // Event handlers
  const handleScroll = () => {
    const box = track.current
    if (!box || box.clientWidth === 0) return
    const index = Math.round(box.scrollLeft / box.clientWidth)
    if (index !== slide) setSlide(index)
  }

  // Early returns
  if (!product) return editing ? <BlocksNoProductHint /> : null
  if (lit) return <BlocksPdpGalleryLit stacked={layout === 'stacked'} lens={lens} />
  if (images.length === 0)
    return (
      <div className={GALLERY.placeholder}>
        <ProductImagePlaceholder />
      </div>
    )

  // Render logic
  const box = `${GALLERY.ratio[ratio] ?? GALLERY.ratio.square} ${GALLERY.media} ${ratio === 'natural' ? GALLERY.natural : ''}${framed ? ` ${FRAME.contain}` : ''}`

  const swipe = (
    <div
      ref={track}
      className={`${GALLERY.track} ${layout === 'stacked' ? 'md:hidden' : ''}${framed ? ` ${FRAME.track}` : ''}`}
      onScroll={handleScroll}
    >
      {images.map((img, i) => (
        <div key={img.url} className={`${GALLERY.slide} ${box}`}>
          <GalleryMedia
            img={img}
            eager={i === 0 && !framed}
            title={product.title}
            onZoom={zoom ? () => setZoomed(i) : undefined}
          />
        </div>
      ))}
    </div>
  )

  return (
    <div
      className={framed ? `${GALLERY.root} ${FRAME.root}` : GALLERY.root}
      data-slot="product-gallery"
    >
      {layout === 'stacked' ? (
        <div className={GALLERY.stacked}>
          {images.map((img, i) => (
            <div key={img.url} className={`${GALLERY.stackedItem} ${box}`}>
              <GalleryMedia
                img={img}
                eager={i < 2}
                title={product.title}
                onZoom={zoom ? () => setZoomed(i) : undefined}
              />
            </div>
          ))}
        </div>
      ) : null}
      {framed ? (
        <div className={FRAME.stage}>
          {swipe}
          {images.length > 1 ? (
            <>
              <StageArrow step={-1} at={slide} count={images.length} onGo={setSlide} />
              <StageArrow step={1} at={slide} count={images.length} onGo={setSlide} />
            </>
          ) : null}
        </div>
      ) : (
        swipe
      )}
      {images.length > 1 ? (
        <div className={framed ? `${GALLERY.dots} ${FRAME.dots}` : GALLERY.dots} aria-hidden="true">
          {images.map((img, i) => (
            <span key={img.url} className={i === slide ? GALLERY.dotOn : GALLERY.dot} />
          ))}
        </div>
      ) : null}
      {framed && images.length > 1 ? (
        <BlocksPdpRail images={images} slide={slide} onPick={setSlide} />
      ) : null}
      {layout === 'thumbnails' && !framed && images.length > 1 ? (
        <div className={`${GALLERY.thumbs} hidden md:flex`}>
          {images.map((img, i) => (
            <button
              key={img.url}
              type="button"
              className={`${GALLERY.thumb} ${i === slide ? GALLERY.thumbOn : GALLERY.thumbOff}`}
              aria-label={copy.ui.picture(i + 1, images.length)}
              aria-current={i === slide}
              onClick={() => setSlide(i)}
            >
              {isVideo(img) ? null : <Picture image={img} alt="" sizes="4rem" fill ariaHidden />}
            </button>
          ))}
        </div>
      ) : null}
      {zoom ? (
        <BlocksPdpZoom
          images={images}
          index={zoomed}
          title={product.title}
          onClose={() => setZoomed(null)}
        />
      ) : null}
    </div>
  )
}

type StageArrowProps = {
  step: 1 | -1
  at: number
  count: number
  onGo: (index: number) => void
}

/** The framed look's previous or next picture, shown while the pointer is over the picture. */
const StageArrow = ({ step, at, count, onGo }: StageArrowProps) => (
  <button
    type="button"
    className={`${step < 0 ? 'left-4' : 'right-4'} ${FRAME.nav}`}
    aria-label={step < 0 ? copy.ui.previousPicture : copy.ui.nextPicture}
    disabled={at + step < 0 || at + step >= count}
    onClick={() => onGo(at + step)}
  >
    <span className={step < 0 ? 'inline-flex rotate-180' : 'inline-flex'}>
      <Icon name="arrow" size={16} />
    </span>
  </button>
)

type GalleryMediaProps = {
  img: MediaImage
  eager: boolean
  title: string
  /** Set when a click zooms. */
  onZoom: (() => void) | undefined
}

/** One picture (or a muted looping video) filling its box, with the zoom button over it. */
const GalleryMedia = ({ img, eager, title, onZoom }: GalleryMediaProps) =>
  isVideo(img) ? (
    <video
      src={img.url}
      className="absolute inset-0 size-full object-cover"
      muted
      loop
      playsInline
      autoPlay
    />
  ) : (
    <>
      <Picture
        image={img}
        alt={img.alt || title}
        sizes={SIZES}
        fill
        loading={eager ? 'eager' : 'lazy'}
        fetchPriority={eager ? 'high' : 'auto'}
      />
      {onZoom ? (
        <button
          type="button"
          className={GALLERY.zoomButton}
          aria-label={copy.ui.zoom}
          onClick={onZoom}
        />
      ) : null}
    </>
  )
