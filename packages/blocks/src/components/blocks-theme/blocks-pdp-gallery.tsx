'use client'

import { useEffect, useRef, useState } from 'react'
import { blocksProductContent as copy } from '../../data/blocks-theme-product'
import type { MediaImage } from '../../types'
import Picture from '../picture'
import ProductImagePlaceholder from '../product-image-placeholder'
import BlocksCardHint from './blocks-card-hint'
import { GALLERY } from './blocks-pdp-styles'
import BlocksPdpZoom from './blocks-pdp-zoom'
import { useProductScope } from './blocks-product-scope'

export type GalleryLayout = 'thumbnails' | 'stacked'
export type GalleryRatio = keyof typeof GALLERY.ratio

type BlocksPdpGalleryProps = {
  layout?: GalleryLayout | undefined
  ratio?: GalleryRatio | undefined
  zoom?: boolean | undefined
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
  if (!product) return editing ? <BlocksCardHint text={copy.hints.noProduct} /> : null
  if (images.length === 0)
    return (
      <div className={GALLERY.placeholder}>
        <ProductImagePlaceholder />
      </div>
    )

  // Render logic
  const box = `${GALLERY.ratio[ratio] ?? GALLERY.ratio.square} ${GALLERY.media} ${ratio === 'natural' ? GALLERY.natural : ''}`

  return (
    <div className={GALLERY.root} data-slot="product-gallery">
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
      <div
        ref={track}
        className={`${GALLERY.track} ${layout === 'stacked' ? 'md:hidden' : ''}`}
        onScroll={handleScroll}
      >
        {images.map((img, i) => (
          <div key={img.url} className={`${GALLERY.slide} ${box}`}>
            <GalleryMedia
              img={img}
              eager={i === 0}
              title={product.title}
              onZoom={zoom ? () => setZoomed(i) : undefined}
            />
          </div>
        ))}
      </div>
      {images.length > 1 ? (
        <div className={GALLERY.dots} aria-hidden="true">
          {images.map((img, i) => (
            <span key={img.url} className={i === slide ? GALLERY.dotOn : GALLERY.dot} />
          ))}
        </div>
      ) : null}
      {layout === 'thumbnails' && images.length > 1 ? (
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
