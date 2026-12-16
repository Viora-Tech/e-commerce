'use client'

import { blocksCardContent as copy } from '../../data/blocks-theme-card'
import type { CardProduct } from '../../types'
import ProductCardSaleBadge from '../product-card-sale-badge'
import BlocksBadge, { type BadgeVariant } from './blocks-badge'
import BlocksCardHint from './blocks-card-hint'
import { cardProductOf, useCardScope } from './blocks-card-scope'
import { BADGE_POSITION, BOXED, PLATE, SALE_AS_BADGE } from './blocks-card-styles'

export type CardBadgeKind = 'auto' | 'sale' | 'soldOut' | 'new' | 'custom' | 'stock'

type BlocksCardBadgeProps = {
  /** In the store's page inside the editor: this block's id, so a click or outline finds it. */
  blockId?: string | undefined
  /** In the theme editor (a hint shows outside a card). */
  editing?: boolean | undefined
  /** Auto: sold out, pre-order or the sale percentage, whichever applies. */
  kind?: CardBadgeKind | undefined
  /** The words of a Custom badge. */
  text?: string | undefined
  /** A New badge shows for this many days after the product was added. */
  newDays?: number | undefined
  position?: keyof typeof BADGE_POSITION | undefined
  variant?: BadgeVariant | undefined
}

const DAY = 86_400_000

const isNew = (product: CardProduct, days: number) => {
  const added = product.createdAt ? Date.parse(product.createdAt) : Number.NaN
  return Number.isFinite(added) && Date.now() - added <= days * DAY
}

type Shown = { text: string; soft: boolean } | 'sale' | null

/** What the badge shows for a product: words (soft: the muted look), the sale percentage, or nothing. */
function shownFor(kind: CardBadgeKind, product: CardProduct, text: string, newDays: number): Shown {
  if (kind === 'custom') return text.trim() ? { text, soft: false } : null
  if (kind === 'new')
    return isNew(product, newDays) ? { text: copy.badge.newItem, soft: false } : null
  const out = product.available <= 0
  if (kind === 'soldOut') return out ? { text: copy.badge.soldOut, soft: true } : null
  if (kind === 'auto' && out)
    return product.preorder
      ? { text: copy.badge.preorder, soft: false }
      : { text: copy.badge.soldOut, soft: true }
  return 'sale'
}

type StockState = 'soldOut' | 'preorder' | 'low' | 'soon'

/** Up to this many left counts as low stock (the imported themes' own rule). */
const LOW = 5

/** A Stock badge's state: launching later, sold out, on pre-order or nearly gone. */
function stockState(product: CardProduct): StockState | null {
  if (product.comingSoon) return 'soon'
  if (product.available <= 0) return product.preorder ? 'preorder' : 'soldOut'
  if (product.preorderOn) return 'preorder'
  return product.available <= LOW ? 'low' : null
}

/** The editor stand-in's words for each kind. */
const sampleFor = (kind: CardBadgeKind, text: string) =>
  kind === 'custom' ? text : kind === 'new' ? copy.badge.newItem : copy.sample.badge

/** A badge on the card's picture or in line: Sale, Sold out, New or custom words. */
export default function BlocksCardBadge({
  blockId,
  editing = false,
  kind = 'auto',
  text = '',
  newDays = 30,
  position = 'corner',
  variant = 'default',
}: BlocksCardBadgeProps) {
  // Hooks
  const scope = useCardScope()

  // Early returns
  if (!scope.inCard) return editing ? <BlocksCardHint text={copy.hints.outsideCard} /> : null
  const product = cardProductOf(scope)
  if (!product) return null

  // Render logic
  if (kind === 'stock') {
    const state = product === 'sample' ? 'preorder' : stockState(product)
    return state ? (
      <div
        data-block-id={blockId}
        className={
          position === 'inline'
            ? BADGE_POSITION.inline
            : `${PLATE.position}${scope.boxed ? ` ${BOXED.badge}` : ''}`
        }
      >
        <span data-slot="badge" className={`${PLATE.base} ${PLATE[state]}`}>
          {state === 'preorder' ? <span aria-hidden="true" className={PLATE.dot} /> : null}
          {copy.badge[state]}
        </span>
      </div>
    ) : null
  }
  const box = BADGE_POSITION[position] ?? BADGE_POSITION.corner
  const shown: Shown =
    product === 'sample'
      ? { text: sampleFor(kind, text), soft: false }
      : shownFor(kind, product, text, newDays)
  const sale = shown === 'sale' && product !== 'sample' ? product : null

  return sale ? (
    <div data-block-id={blockId} className={`${box} ${SALE_AS_BADGE}`}>
      <ProductCardSaleBadge
        pricePaise={sale.pricePaise}
        mrpPaise={sale.mrpPaise}
        variantId={sale.quickAddVariantId}
        variants={sale.variantPrices}
      />
    </div>
  ) : shown && shown !== 'sale' ? (
    <div data-block-id={blockId} className={box}>
      <BlocksBadge text={shown.text} variant={shown.soft ? 'secondary' : variant} />
    </div>
  ) : null
}
