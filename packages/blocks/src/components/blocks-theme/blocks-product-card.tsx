import { blocksSectionsContent as sc } from '../../data/blocks-theme-sections'
import type { CardProduct } from '../../types'
import Picture from '../picture'
import Price from '../price'
import ProductCardSaleBadge from '../product-card-sale-badge'
import ProductImagePlaceholder from '../product-image-placeholder'
import BlocksBadge from './blocks-badge'
import { CARD, CARD_RATIO } from './blocks-commerce-styles'

export type CardRatio = keyof typeof CARD_RATIO

export type CardOptions = {
  ratio?: CardRatio | undefined
  /** The "−N%", "Sold out" or "Pre-order" badge on the picture. */
  showBadge?: boolean | undefined
  showVendor?: boolean | undefined
}

type BlocksProductCardProps = CardOptions & {
  /** Null: an editor-only stand-in (no product chosen or none in the store yet). */
  product: CardProduct | null
  /** The picture's width in its grid, for `sizes`. */
  sizes?: string | undefined
}

/**
 * The Blocks theme's product card (shadcn Card, flat): the picture with a badge in its corner,
 * then the vendor, the title and the Price, all one link to the product. With no product it draws
 * a quiet stand-in with the same shape, which only the editor shows.
 */
export default function BlocksProductCard({
  product,
  sizes = '(min-width: 64rem) 25vw, (min-width: 48rem) 33vw, 50vw',
  ratio = 'square',
  showBadge = true,
  showVendor = false,
}: BlocksProductCardProps) {
  // Render logic
  const box = `${CARD.media} ${CARD_RATIO[ratio] ?? CARD_RATIO.square}`

  // Early returns
  if (!product) {
    return (
      <div data-slot="product-card" data-placeholder="" className={CARD.root}>
        <div className={box}>
          <div className={CARD.placeholder}>
            <ProductImagePlaceholder />
          </div>
        </div>
        <div className={CARD.body}>
          <span className={CARD.title}>{sc.card.placeholderTitle}</span>
          <span className={CARD.placeholderPrice}>{sc.card.placeholderPrice}</span>
        </div>
      </div>
    )
  }

  const [image] = product.images
  const preorder = product.available <= 0 ? (product.preorder ?? null) : null
  const soldOut = product.available <= 0 && !preorder

  return (
    <a href={`/products/${product.handle}`} data-slot="product-card" className={CARD.root}>
      <div className={box}>
        {image ? (
          <Picture
            image={image}
            alt={image.alt || product.title}
            width={533}
            height={533}
            sizes={sizes}
          />
        ) : (
          <div className={CARD.placeholder}>
            <ProductImagePlaceholder />
          </div>
        )}
        {showBadge ? (
          <div className={`${CARD.badges} ${CARD.sale}`}>
            {soldOut ? (
              <BlocksBadge text={sc.card.soldOut} variant="secondary" />
            ) : preorder ? (
              <BlocksBadge text={sc.card.preorder} />
            ) : (
              <ProductCardSaleBadge
                pricePaise={product.pricePaise}
                mrpPaise={product.mrpPaise}
                variantId={product.quickAddVariantId}
                variants={product.variantPrices}
              />
            )}
          </div>
        ) : null}
      </div>
      <div className={CARD.body}>
        {showVendor && product.vendor ? (
          <span className={CARD.vendor}>{product.vendor}</span>
        ) : null}
        <span className={CARD.title}>{product.title}</span>
        <div className={CARD.price}>
          <Price
            pricePaise={product.pricePaise}
            mrpPaise={product.mrpPaise}
            showSaving={false}
            variantId={product.quickAddVariantId}
            variants={product.variantPrices}
          />
        </div>
      </div>
    </a>
  )
}
