import { blocksKitContent as copy } from '../../data/blocks-kit'
import { safeHref } from '../../slot-types'
import Picture from '../picture'
import ProductImagePlaceholder from '../product-image-placeholder'
import { BRAND_TILE } from './brand-styles'
import type { KitTileProps } from './kit-tile'

export type KitBrandTileProps = {
  id?: string | undefined
  /** The brand's collection, by handle: its picture, name and link unless set here. */
  collection: string
  image?: { url?: string; alt?: string } | null | undefined
  name: string
  link: string
  /** The collection's title and picture (its own, else a product's), found when the page resolves. */
  resolved?: { title: string; picture: KitTileProps['resolved'] } | null | undefined
  editing?: boolean | undefined
}

/**
 * A brand: a square picture with its name under it, linked to the brand's collection. Draws
 * nothing on the live site while there is no picture.
 */
export default function KitBrandTile({
  id,
  collection,
  image,
  name,
  link,
  resolved,
  editing = false,
}: KitBrandTileProps) {
  // Render logic
  const own = image?.url ? { url: image.url, alt: image.alt ?? '' } : null
  const picture = own ?? resolved?.picture ?? null
  const label = name.trim() || resolved?.title || ''
  const href = safeHref(link) ?? (collection ? `/collections/${collection}` : null)

  // Early returns
  if (!picture && !editing) return null

  const body = (
    <>
      <span className={BRAND_TILE.media}>
        {picture ? (
          <Picture image={{ ...picture, alt: '' }} alt="" sizes="12.5rem" fill />
        ) : (
          <ProductImagePlaceholder />
        )}
      </span>
      <span className={BRAND_TILE.name}>{label || copy.brandTile.hint}</span>
    </>
  )

  return href ? (
    <a data-block-id={id} data-slot="brand-tile" href={href} className={BRAND_TILE.root}>
      {body}
    </a>
  ) : (
    <div data-block-id={id} data-slot="brand-tile" className={BRAND_TILE.root}>
      {body}
    </div>
  )
}
