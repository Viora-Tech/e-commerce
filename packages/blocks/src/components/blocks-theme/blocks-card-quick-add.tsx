'use client'

import { type MouseEvent, useState } from 'react'
import { blocksCardContent as copy } from '../../data/blocks-theme-card'
import {
  announceCartAddFailed,
  announceCartAdded,
  announceCartAdding,
  trackCommerce,
  useStoreActions,
} from '../../store-actions'
import BlocksCardHint from './blocks-card-hint'
import { cardProductOf, useCardScope } from './blocks-card-scope'
import { BOXED, QUICK_ADD } from './blocks-card-styles'
import { BUY } from './blocks-pdp-styles'
import { BK, BUTTON } from './blocks-theme-styles'

type BlocksCardQuickAddProps = {
  /** In the store's page inside the editor: this block's id, so a click or outline finds it. */
  blockId?: string | undefined
  /** In the theme editor (a hint shows outside a card). */
  editing?: boolean | undefined
  variant?: 'default' | 'outline' | 'dark' | undefined
  width?: 'fit' | 'fill' | undefined
  size?: 'default' | 'tall' | undefined
  /** Capitals in the heading font. */
  caps?: boolean | undefined
  /** The button's words; "Quick add" when empty. */
  label?: string | undefined
  /** A pre-order opens the product page, where its ship date and terms are. */
  preorderOpens?: boolean | undefined
}

type State = 'idle' | 'adding' | 'added' | 'failed'

const LABEL: Record<State, string> = {
  idle: copy.quickAdd.add,
  adding: copy.quickAdd.add,
  added: copy.quickAdd.added,
  failed: copy.quickAdd.failed,
}

/**
 * Quick add: one click puts a single-variant product in the cart (the storefront's own add to
 * cart action); a product with options links to its page to choose them. Sits above the title's
 * stretched link. In the editor it is a picture and never adds.
 */
export default function BlocksCardQuickAdd({
  blockId,
  editing = false,
  variant = 'outline',
  width = 'fill',
  size = 'default',
  caps = false,
  label = '',
  preorderOpens = false,
}: BlocksCardQuickAddProps) {
  // Hooks
  const scope = useCardScope()
  const { addToCart, addLine } = useStoreActions()
  const [state, setState] = useState<State>('idle')
  /** Why the cart refused it, under the button; null when it did not. */
  const [refusal, setRefusal] = useState<string | null>(null)

  // Event handlers
  const handleAdd = async (e: MouseEvent<HTMLButtonElement>) => {
    const product = scope.product
    const variantId = product?.quickAddVariantId
    if (!product || !variantId || !addToCart) return
    // Read now: the button is disabled while adding, so it is no longer the focused one when
    // the add-to-cart animation (storefront `lib/cart-motion.ts`) looks for it.
    const button = e.currentTarget
    setState('adding')
    setRefusal(null)
    // The Cart drawer opens now with this line; the cart's answer fills in the rest.
    announceCartAdding({
      variantId,
      title: product.title,
      variantTitle: null,
      imageUrl: product.images?.[0]?.url ?? null,
      handle: product.handle,
      quantity: 1,
      linePaise: product.pricePaise,
    })
    try {
      // `addLine` is the same add without the announcement, so this one can carry the button.
      const refused = await (addLine ?? addToCart)(variantId, 1)
      setState(refused ? 'failed' : 'added')
      setRefusal(refused?.error || null)
      if (refused) announceCartAddFailed({ variantId, error: refused.error })
      if (!refused && addLine) announceCartAdded({ button, variantId })
      if (!refused)
        trackCommerce({
          name: 'AddToCart',
          productId: product.id,
          variantId,
          valuePaise: product.pricePaise ?? undefined,
          numItems: 1,
        })
    } catch {
      setState('failed')
      announceCartAddFailed({ variantId })
    }
  }

  // Early returns
  if (!scope.inCard) return editing ? <BlocksCardHint text={copy.hints.outsideCard} /> : null
  const product = cardProductOf(scope)
  if (!product) return null

  // Render logic
  // In a box the card gives the button its look, so the two never set the same thing.
  const look = scope.boxed
    ? BOXED.button
    : variant === 'dark'
      ? QUICK_ADD.dark
      : (BUTTON[variant] ?? BUTTON.outline)
  const extra = `${size === 'tall' ? ` ${QUICK_ADD.tall}` : ''}${caps ? ` ${QUICK_ADD.caps}` : ''}`
  const classes = `${BUTTON.base} ${look} ${BK.focus} ${width === 'fill' ? QUICK_ADD.fill : ''}${extra}`
  const sample = product === 'sample'
  const soldOut = !sample && product.available <= 0 && !product.preorder
  const opens =
    !sample && preorderOpens && !soldOut && Boolean(product.preorder || product.preorderOn)
  const choose = !sample && (opens || !product.quickAddVariantId) && !(preorderOpens && soldOut)
  const words = state === 'idle' && label.trim() ? label : LABEL[state]

  return (
    <div
      data-block-id={blockId}
      className={scope.boxed ? `${QUICK_ADD.wrap} ${BOXED.add}` : QUICK_ADD.wrap}
    >
      {choose ? (
        <a href={`/products/${product.handle}`} className={classes} data-slot="button">
          {opens ? copy.badge.preorder : copy.quickAdd.choose}
        </a>
      ) : (
        <button
          type="button"
          className={classes}
          data-slot="button"
          // The Rust page's plain script adds this variant (storefront-rs `card_script.rs`).
          data-variant-id={sample ? undefined : (product.quickAddVariantId ?? undefined)}
          disabled={soldOut || state === 'adding'}
          onClick={sample ? undefined : handleAdd}
          aria-live="polite"
        >
          {soldOut
            ? copy.quickAdd.soldOut
            : !sample && product.preorder && state === 'idle'
              ? product.preorder.buttonLabel
              : words}
        </button>
      )}
      {refusal ? (
        <p className={`m-0! mt-2! ${BUY.error}`} role="alert">
          {refusal}
        </p>
      ) : null}
    </div>
  )
}
