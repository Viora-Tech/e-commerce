'use client'

import { createContext, use } from 'react'
import type { CardProduct } from '../../types'

/**
 * What a product card's child blocks read (Horizon's "closest.product"): the product the card
 * shows and the card's own options. A Product grid sets it once per product around the same block
 * tree; a Product card with its own chosen product sets it for itself. Outside any card a card
 * block has no product and draws nothing (a hint in the editor).
 */
export type CardScope = {
  /** Null: an editor stand-in (no product chosen, or none in the store yet). */
  product: CardProduct | null
  /** Inside a Product card (or a grid cell): card blocks draw stand-ins when it has no product. */
  inCard: boolean
  /** In the theme editor: stand-ins and hints may show. */
  editing: boolean
  /** Inside a Product grid, which picks the products. */
  inGrid: boolean
  ratio: CardRatio
  radius: CardRadius
  layout: CardLayout
  /** The card sits in a box of its own (`BOXED` in `./blocks-card-styles.ts`). */
  boxed?: boolean | undefined
  /** The picture's width in its grid, for `sizes`. */
  sizes: string
}

export type CardRatio = 'square' | 'portrait' | 'landscape' | 'tall'
export type CardRadius = 'theme' | 'none' | 'round'
export type CardLayout = 'below' | 'over'

export const CARD_SCOPE_DEFAULT: CardScope = {
  product: null,
  inCard: false,
  editing: false,
  inGrid: false,
  ratio: 'square',
  radius: 'theme',
  layout: 'below',
  sizes: '(min-width: 64rem) 25vw, (min-width: 48rem) 33vw, 50vw',
}

export const CardScopeContext = createContext<CardScope>(CARD_SCOPE_DEFAULT)

/** The card around a block (its product and options). */
export function useCardScope(): CardScope {
  return use(CardScopeContext)
}

/** A card block's product, or `'sample'` for an editor stand-in, or null to draw nothing. */
export function cardProductOf(scope: CardScope): CardProduct | 'sample' | null {
  if (scope.product) return scope.product
  return scope.editing && scope.inCard ? 'sample' : null
}
