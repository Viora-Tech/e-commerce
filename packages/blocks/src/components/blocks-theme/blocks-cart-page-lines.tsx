'use client'

import { useTransition } from 'react'
import { blocksCartContent as copy } from '../../data/blocks-theme-cart'
import { useFormatCart } from '../../money-format'
import type { BlocksCartView } from '../../types'
import { LINES } from './blocks-cart-styles'
import { BK } from './blocks-theme-styles'

type BlocksCartPageLinesProps = {
  view: BlocksCartView
  /** The storefront's own line action; unset in the editor, where the buttons are a picture. */
  setQuantity?: ((lineId: string, quantity: number) => Promise<void>) | undefined
  imageSize?: keyof typeof LINES.sizes | undefined
}

/**
 * The cart's lines: picture, name and variant, pre-order badge and note, a quantity stepper and
 * Remove (the storefront's own quantity action), and the line total.
 */
export default function BlocksCartPageLines({
  view,
  setQuantity,
  imageSize = 'medium',
}: BlocksCartPageLinesProps) {
  // Hooks
  const money = useFormatCart()
  const [pending, start] = useTransition()

  // Event handlers
  const handleSet = (lineId: string, quantity: number) => {
    if (setQuantity) start(() => setQuantity(lineId, quantity))
  }

  // Early returns
  if (view.lines.length === 0) return null

  return (
    <ul className={LINES.list} aria-busy={pending} data-slot="cart-lines">
      {view.lines.map((l) => (
        <li key={l.id} className={LINES.line}>
          <a
            href={`/products/${l.productHandle}`}
            className={`${LINES.image} ${LINES.sizes[imageSize] ?? LINES.sizes.medium}`}
            tabIndex={-1}
          >
            {l.imageUrl ? <img src={l.imageUrl} alt={l.productTitle} loading="lazy" /> : null}
          </a>
          <div className={LINES.info}>
            <a href={`/products/${l.productHandle}`} className={LINES.title}>
              {l.productTitle}
            </a>
            {l.variantTitle ? <p className={LINES.variant}>{l.variantTitle}</p> : null}
            {l.preorder ? <span className={LINES.badge}>{l.preorder.badge}</span> : null}
            {l.preorder?.note ? <p className={LINES.note}>{l.preorder.note}</p> : null}
            {l.priceChanged ? (
              <p className={LINES.note} role="status">
                {view.priceChangedNote}
              </p>
            ) : null}
            <div className={LINES.actions}>
              <fieldset
                className={`m-0 p-0 ${LINES.stepper}`}
                aria-label={copy.ui.quantity(l.productTitle)}
              >
                <button
                  type="button"
                  className={`${LINES.step} ${BK.focus}`}
                  aria-label={copy.ui.decrease}
                  disabled={pending || l.quantity <= 1}
                  onClick={() => handleSet(l.id, l.quantity - 1)}
                >
                  −
                </button>
                <output className={LINES.qty}>{l.quantity}</output>
                <button
                  type="button"
                  className={`${LINES.step} ${BK.focus}`}
                  aria-label={copy.ui.increase}
                  disabled={pending || (l.available > 0 && l.quantity >= l.available)}
                  onClick={() => handleSet(l.id, l.quantity + 1)}
                >
                  +
                </button>
              </fieldset>
              <button
                type="button"
                className={`${LINES.remove} ${BK.focus}`}
                disabled={pending}
                onClick={() => handleSet(l.id, 0)}
              >
                {copy.ui.remove}
              </button>
            </div>
          </div>
          <span className={LINES.price}>{money.line(l)}</span>
        </li>
      ))}
    </ul>
  )
}
