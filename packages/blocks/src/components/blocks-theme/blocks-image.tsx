import { blocksSectionsContent as sc } from '../../data/blocks-theme-sections'
import { safeHref } from '../../slot-types'
import Picture from '../picture'
import ProductImagePlaceholder from '../product-image-placeholder'
import { IMAGE, IMAGE_RATIO } from './blocks-commerce-styles'

export type ImageRatio = keyof typeof IMAGE_RATIO
export type ImageFit = 'cover' | 'contain'

/** A picture from Files; the storefront adds `variants` and `thumbhash` from the media library. */
export type BlocksImageSource = {
  url: string
  alt?: string | null | undefined
  variants?: Record<string, { avif: string; webp: string }> | null | undefined
  thumbhash?: string | null | undefined
  width?: number | null | undefined
}

export type BlocksImageProps = {
  image?: BlocksImageSource | null | undefined
  /** Shown below 48rem instead of `image` when set. */
  phoneImage?: BlocksImageSource | null | undefined
  ratio?: ImageRatio | undefined
  fit?: ImageFit | undefined
  /** `theme`: the theme's corner radius; `none`: square corners. */
  radius?: 'theme' | 'none' | undefined
  href?: string | undefined
  /** The page's main picture (the largest one in view on load): loaded first, never lazily. */
  priority?: boolean | undefined
  /** The picture's width on the page, for `srcset` (`sizes`); the full page width by default. */
  sizes?: string | undefined
  /** In the editor with no picture: a stand-in box and a hint. */
  editing?: boolean | undefined
}

/**
 * The Blocks theme's Image: a picture from Files in a box of a set shape (or its own), covering
 * or fitting it, with an optional phone picture, link and rounded corners from the theme. The
 * picture is served as AVIF and WebP at every width (`Picture`).
 */
export default function BlocksImage({
  image,
  phoneImage,
  ratio = 'auto',
  fit = 'cover',
  radius = 'theme',
  href,
  priority = false,
  sizes = '(min-width: 80rem) 80rem, 100vw',
  editing = false,
}: BlocksImageProps) {
  // Render logic
  const url = image?.url?.trim() ?? ''
  const link = href ? safeHref(href) : null
  const shape = IMAGE_RATIO[ratio] ?? ''
  const className = [
    IMAGE.box,
    shape,
    shape ? IMAGE.shaped : IMAGE.natural,
    fit === 'contain' ? IMAGE.contain : IMAGE.cover,
    radius === 'none' ? '' : IMAGE.rounded,
  ]
    .filter(Boolean)
    .join(' ')

  // Early returns
  if (!image || !url) {
    if (!editing) return null
    return (
      <div data-slot="image" data-placeholder="" className={IMAGE.empty}>
        <ProductImagePlaceholder />
        <span>{sc.hints.pickImage}</span>
      </div>
    )
  }

  const picture = (
    <Picture
      image={{ ...image, alt: image.alt ?? '' }}
      phone={phoneImage?.url ? { ...phoneImage, alt: phoneImage.alt ?? '' } : null}
      alt={image.alt ?? ''}
      sizes={sizes}
      placeholder={fit !== 'contain'}
      loading={priority ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : undefined}
    />
  )

  if (link) {
    return (
      <a href={link} data-slot="image" className={className}>
        {picture}
      </a>
    )
  }

  return (
    <div data-slot="image" className={className}>
      {picture}
    </div>
  )
}
