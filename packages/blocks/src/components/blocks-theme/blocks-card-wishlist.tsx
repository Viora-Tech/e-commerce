'use client'

import type { MouseEvent } from 'react'
import { blocksCardContent as copy } from '../../data/blocks-theme-card'
import { toggleWishlist, useWishlist } from '../../wishlist'
import Icon from '../icon'
import BlocksCardHint from './blocks-card-hint'
import { cardProductOf, useCardScope } from './blocks-card-scope'
import { BOXED, HEART, WISHLIST } from './blocks-card-styles'
import { BK } from './blocks-theme-styles'

type BlocksCardWishlistProps = {
  /** In the store's page inside the editor: this block's id, so a click or outline finds it. */
  blockId?: string | undefined
  /** In the theme editor (a hint shows outside a card; the heart never saves). */
  editing?: boolean | undefined
}

/** An imported theme with its own wishlist script: it listens for hearts on the whole page. */
const themeHasWishlist = () =>
  typeof (window as { Wishlist?: { toggle?: unknown } }).Wishlist?.toggle === 'function'

/**
 * The heart on a card's picture: saves the product to this device's wishlist. Inside an imported
 * theme that keeps its own wishlist (its header count and wishlist page), the heart carries that
 * theme's attributes and its script does the saving, so both show the same list.
 */
export default function BlocksCardWishlist({ blockId, editing = false }: BlocksCardWishlistProps) {
  // Hooks
  const scope = useCardScope()
  const saved = useWishlist()

  // Event handlers
  const handleToggle = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    if (scope.product && !editing && !themeHasWishlist()) toggleWishlist(scope.product.handle)
  }

  // Early returns
  if (!scope.inCard) return editing ? <BlocksCardHint text={copy.hints.outsideCard} /> : null
  const product = cardProductOf(scope)
  if (!product) return null

  // Render logic
  const sample = product === 'sample'

  return (
    <button
      type="button"
      data-block-id={blockId}
      className={`${WISHLIST} ${scope.boxed ? BOXED.heart : HEART} ${BK.focus}`}
      aria-pressed={!sample && saved.includes(product.handle)}
      aria-label={copy.wishlist.save(sample ? copy.sample.title : product.title)}
      {...(sample || editing
        ? {}
        : { 'data-wishlist-toggle': '', 'data-wishlist-handle': product.handle })}
      onClick={handleToggle}
    >
      <span className="group-aria-pressed/heart:hidden">
        <Icon name="heart" size={18} />
      </span>
      <span className="hidden text-(--primary) group-aria-pressed/heart:block">
        <Icon name="heart-filled" size={18} />
      </span>
    </button>
  )
}
