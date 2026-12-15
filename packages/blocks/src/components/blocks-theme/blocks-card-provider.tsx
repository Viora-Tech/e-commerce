'use client'

import type { ReactNode } from 'react'
import { withImageVariants } from '../../image-variants'
import { type CardScope, CardScopeContext, useCardScope } from './blocks-card-scope'

type BlocksCardProviderProps = {
  /** What changes for the blocks inside; the rest comes from the card or grid around them. */
  value: Partial<CardScope>
  children: ReactNode
}

/**
 * Hands a card's product and options to its child blocks. A Product grid wraps the same card
 * tree in one per product; a Product card with its own product wraps itself.
 */
export default function BlocksCardProvider({ value, children }: BlocksCardProviderProps) {
  // Hooks
  const parent = useCardScope()

  // Render logic
  const given = value.product ? { ...value, product: withImageVariants(value.product) } : value
  const scope: CardScope = { ...parent, ...given }

  return <CardScopeContext value={scope}>{children}</CardScopeContext>
}
