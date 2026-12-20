import { BlocksCardProvider } from '@commerce/blocks/parts'
import type { CSSProperties } from 'react'
import { blocksCardContent as copy } from '../../data/blocks-theme-card'
import { compactProduct } from '../../image-variants'
import { asSlot, type SlotRender } from '../../slot-types'
import type { CardProduct } from '../../types'
import BlocksCardHint from './blocks-card-hint'
import {
  CAROUSEL,
  CAROUSEL_ITEM,
  GRID_COLUMNS,
  GRID_PHONE,
  GRID_PHONE_CAROUSEL,
  GRID_WIDE,
  NUMBERED,
  PRODUCT_ROW,
} from './blocks-commerce-styles'

export type ProductGridLayout = 'grid' | 'carousel' | 'row'

type BlocksProductGridProps = {
  /** The grid's card: one Product card block tree, repeated for every product. */
  content: unknown
  /** Whether the card slot holds any block (else the editor says to add a card). */
  hasCard: boolean
  products: CardProduct[]
  columns?: number | undefined
  phoneColumns?: number | 'carousel' | undefined
  layout?: ProductGridLayout | undefined
  /** Gap between cards, px. */
  gap?: number | undefined
  /** Space between rows, px; the same as `gap` when not set. */
  rowGap?: number | undefined
  /** Gap on a phone, px, between columns and rows; blank keeps the others. */
  phoneGap?: number | undefined
  /** Columns on a very wide screen (100rem and up), 4 to 6; blank keeps `columns`. */
  wideColumns?: number | undefined
  /** Every row as tall as the tallest one. */
  evenRows?: boolean | undefined
  /** "No. 01" in outlined figures over each card of a grid. */
  numbered?: boolean | undefined
  /** In the editor with no products: this many stand-in cards; zero on the live site. */
  placeholders?: number | undefined
  editing: boolean
}

/** The picture's share of the window per column count, for the cards' `sizes`. */
const sizesFor = (columns: number, phone: number) =>
  `(min-width: 64rem) ${Math.round(100 / columns)}vw, (min-width: 48rem) ${Math.round(100 / Math.min(columns, 3))}vw, ${Math.round(100 / phone)}vw`

/**
 * Product cards from a collection, as a grid (2 to 6 columns, 1 or 2 on a phone, or a
 * sideways row there) or a carousel
 * (one row that scrolls sideways and snaps, no script), or a row whose cards share the width and
 * scroll only when they run out of room. Every cell draws the same card block tree
 * (the grid's one Product card) with that cell's product, as Shopify Horizon's product list does.
 * Stand-in cards fill it in the editor when the store has no products to show.
 */
export default function BlocksProductGrid({
  content,
  hasCard,
  products,
  columns = 4,
  phoneColumns = 2,
  layout = 'grid',
  gap = 24,
  rowGap,
  phoneGap,
  wideColumns,
  evenRows = false,
  numbered = false,
  placeholders = 0,
  editing,
}: BlocksProductGridProps) {
  // Early returns
  if (!hasCard) return editing ? <BlocksCardHint text={copy.hints.addCard} /> : null
  const items: (CardProduct | null)[] =
    products.length > 0 ? products : Array.from({ length: placeholders }, () => null)
  if (items.length === 0) return null

  // Render logic
  const cols = Math.min(6, Math.max(2, Math.round(columns)))
  const phone = phoneColumns === 1 ? 1 : 2
  const small = typeof phoneGap === 'number'
  const style = {
    '--grid-gap': `${Math.min(gap, 96) / 16}rem`,
    ...(small ? { '--grid-phone-gap': `${Math.max(0, Math.min(phoneGap, 96)) / 16}rem` } : {}),
  } as CSSProperties
  const gridStyle =
    typeof rowGap === 'number' ? { ...style, rowGap: `${Math.min(rowGap, 96) / 16}rem` } : style
  const sizes = sizesFor(cols, phoneColumns === 'carousel' ? 10 / 7 : phone)
  const Card = asSlot(content)

  return layout === 'carousel' ? (
    <div data-slot="product-carousel" className={CAROUSEL.track} style={style}>
      {items.map((product, i) => (
        <div key={product?.id ?? i} className={`${CAROUSEL.item} ${CAROUSEL_ITEM[cols]}`}>
          <GridCell card={Card} product={product} editing={editing} sizes={sizes} />
        </div>
      ))}
    </div>
  ) : layout === 'row' ? (
    <div data-slot="product-row" className={PRODUCT_ROW.track} style={style}>
      {items.map((product, i) => (
        <div key={product?.id ?? i} className={PRODUCT_ROW.item}>
          <GridCell card={Card} product={product} editing={editing} sizes={sizes} />
        </div>
      ))}
    </div>
  ) : (
    <div
      data-slot="product-grid"
      className={`grid w-full gap-(--grid-gap) ${phoneColumns === 'carousel' ? GRID_PHONE_CAROUSEL : GRID_PHONE[phone]} ${GRID_COLUMNS[cols]}${GRID_WIDE[wideColumns ?? 0] ? ` ${GRID_WIDE[wideColumns ?? 0]}` : ''}${evenRows ? ' auto-rows-fr' : ''}${small ? ' max-md:gap-(--grid-phone-gap)!' : ''}${numbered ? ` ${NUMBERED.grid}` : ''}`}
      style={gridStyle}
    >
      {items.map((product, i) => (
        <div
          key={product?.id ?? i}
          className={`flex min-w-0 flex-col${numbered ? ` ${NUMBERED.item}` : ''}`}
        >
          {numbered ? (
            <p aria-hidden className={NUMBERED.plaque}>
              <span className={NUMBERED.prefix}>{copy.grid.number}</span>
              <span className={NUMBERED.figure}>{String(i + 1).padStart(2, '0')}</span>
            </p>
          ) : null}
          <GridCell card={Card} product={product} editing={editing} sizes={sizes} />
        </div>
      ))}
    </div>
  )
}

type GridCellProps = {
  card: SlotRender
  product: CardProduct | null
  editing: boolean
  sizes: string
}

/** One cell: the grid's card tree with this cell's product, sent small (the provider rebuilds it). */
const GridCell = ({ card: Card, product, editing, sizes }: GridCellProps) => (
  <BlocksCardProvider
    value={{ product: product && compactProduct(product), inGrid: true, editing, sizes }}
  >
    <Card className="contents" minEmptyHeight={64} />
  </BlocksCardProvider>
)
