import type { CSSProperties } from 'react'
import type { CardProduct } from '../../types'
import { CAROUSEL, CAROUSEL_ITEM, GRID_COLUMNS, GRID_PHONE } from './blocks-commerce-styles'
import BlocksProductCard, { type CardOptions } from './blocks-product-card'

export type ProductGridLayout = 'grid' | 'carousel'

type BlocksProductGridProps = CardOptions & {
  products: CardProduct[]
  columns?: number | undefined
  phoneColumns?: number | undefined
  layout?: ProductGridLayout | undefined
  /** Gap between cards, px. */
  gap?: number | undefined
  /** In the editor with no products: this many stand-in cards; zero on the live site. */
  placeholders?: number | undefined
}

/** The picture's share of the window per column count, for the cards' `sizes`. */
const sizesFor = (columns: number, phone: number) =>
  `(min-width: 64rem) ${Math.round(100 / columns)}vw, (min-width: 48rem) ${Math.round(100 / Math.min(columns, 3))}vw, ${Math.round(100 / phone)}vw`

/**
 * Product cards from a collection, as a grid (2 to 6 columns, 1 or 2 on a phone) or a carousel
 * (one row that scrolls sideways and snaps, no script). Stand-in cards fill it in the editor when
 * the store has no products to show; the live site then draws nothing.
 */
export default function BlocksProductGrid({
  products,
  columns = 4,
  phoneColumns = 2,
  layout = 'grid',
  gap = 24,
  placeholders = 0,
  ...card
}: BlocksProductGridProps) {
  // Render logic
  const cols = Math.min(6, Math.max(2, Math.round(columns)))
  const phone = phoneColumns === 1 ? 1 : 2
  const items: (CardProduct | null)[] =
    products.length > 0 ? products : Array.from({ length: placeholders }, () => null)
  const style = { '--grid-gap': `${Math.min(gap, 96) / 16}rem` } as CSSProperties
  const sizes = sizesFor(cols, phone)

  // Early returns
  if (items.length === 0) return null

  if (layout === 'carousel') {
    return (
      <div data-slot="product-carousel" className={CAROUSEL.track} style={style}>
        {items.map((product, i) => (
          <div key={product?.id ?? i} className={`${CAROUSEL.item} ${CAROUSEL_ITEM[cols]}`}>
            <BlocksProductCard product={product} sizes={sizes} {...card} />
          </div>
        ))}
      </div>
    )
  }

  return (
    <div
      data-slot="product-grid"
      className={`grid w-full gap-(--grid-gap) ${GRID_PHONE[phone]} ${GRID_COLUMNS[cols]}`}
      style={style}
    >
      {items.map((product, i) => (
        <BlocksProductCard key={product?.id ?? i} product={product} sizes={sizes} {...card} />
      ))}
    </div>
  )
}
