'use client'

import type { ReactNode } from 'react'
import { blocksCardContent as copy } from '../../data/blocks-theme-card'
import { withImageVariants } from '../../image-variants'
import type { CardProduct } from '../../types'
import BlocksCardHint from './blocks-card-hint'
import {
  type CardLayout,
  type CardRadius,
  type CardRatio,
  type CardScope,
  CardScopeContext,
  useCardScope,
} from './blocks-card-scope'
import { BOXED, CARD_EVEN, CARD_RADIUS, CARD_RATIO, CARD_ROOT } from './blocks-card-styles'

type BlocksCardRootProps = {
  id?: string | undefined
  /** The card's own chosen product; left out inside a grid, which gives each cell its product. */
  product?: CardProduct | null | undefined
  /** Whether the card has a product of its own to look up (a handle is set). */
  ownProduct: boolean
  editing: boolean
  ratio: CardRatio
  radius: CardRadius
  layout: CardLayout
  /** As tall as the other cards in its row. */
  even?: boolean | undefined
  /** In a box of its own. */
  boxed?: boolean | undefined
  /** The slot's blocks, drawn by the server. */
  children: ReactNode
}

/**
 * The Product card's box (Shopify Horizon's product card): a `group/card` that hands its product
 * and options to the blocks inside. Its product is its own chosen one, else the grid cell's. With
 * none it is an editor-only stand-in; the live store draws nothing.
 */
export default function BlocksCardRoot({
  id,
  product,
  ownProduct,
  editing,
  ratio,
  radius,
  layout,
  even = false,
  boxed = false,
  children,
}: BlocksCardRootProps) {
  // Hooks
  const parent = useCardScope()

  // Render logic
  const shown = product ? withImageVariants(product) : ownProduct ? null : parent.product
  const scope: CardScope = {
    ...parent,
    product: shown,
    inCard: true,
    editing: editing || parent.editing,
    ratio,
    radius,
    layout,
    boxed: boxed && layout !== 'over',
  }
  const over = layout === 'over'
  const hint = !shown && !parent.inGrid && scope.editing ? copy.hints.pickProduct : null

  // Early returns
  if (!shown && !scope.editing) return null

  return (
    <div
      data-slot="product-card"
      data-block-id={id}
      data-placeholder={shown ? undefined : ''}
      data-layout={layout}
      className={`${CARD_ROOT}${even ? ` ${CARD_EVEN.root}` : ''}${scope.boxed ? ` ${BOXED.root}` : ''} ${over ? `${CARD_RATIO[ratio] ?? CARD_RATIO.square} ${CARD_RADIUS[radius] ?? ''} overflow-hidden` : ''}`}
    >
      <CardScopeContext value={scope}>{children}</CardScopeContext>
      {hint ? <BlocksCardHint text={hint} /> : null}
    </div>
  )
}
