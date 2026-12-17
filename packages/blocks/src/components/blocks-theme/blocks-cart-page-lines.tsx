'use client'

import { useTransition } from 'react'
import { blocksCartContent as copy } from '../../data/blocks-theme-cart'
import type { BlocksCartView } from '../../types'
import Icon from '../icon'
import CartBreak from '../quantity-breaks/cart-break'
import CartBreakNudge from '../quantity-breaks/cart-break-nudge'
import { LINES_SOFT } from './blocks-cart-look-styles'
import { LINES } from './blocks-cart-styles'
import { BK } from './blocks-theme-styles'

type BlocksCartPageLinesProps = {
  view: BlocksCartView
  /** The storefront's own line action; unset in the editor, where the buttons are a picture. */
  setQuantity?: ((lineId: string, quantity: number) => Promise<void>) | undefined
  imageSize?: keyof typeof LINES.sizes | undefined
  /** `soft`: round steppers, the pre-order badge in the accent colour, its own picture size. */
  look?: 'plain' | 'soft' | undefined
}

/**
 * The cart's lines: picture, name and variant, pre-order badge and note, a quantity stepper and
 * Remove (the storefront's own quantity action), and the line total.
 */
export default function BlocksCartPageLines({
  view,
  setQuantity,
  imageSize = 'medium',
  look = 'plain',
}: BlocksCartPageLinesProps) {
  // Hooks
  const [pending, start] = useTransition()

  // Event handlers
  const handleSet = (lineId: string, quantity: number) => {
    if (setQuantity) start(() => setQuantity(lineId, quantity))
  }

  // Early returns
  if (view.lines.length === 0) return null

  // Render logic
  const soft = look === 'soft'
  const S = soft ? LINES_SOFT : LINES

  return (
    <>
      <CartBreakNudge nudge={view.nudge} className="mb-4!" />
      <ul className={S.list} aria-busy={pending} data-slot="cart-lines">
        {view.lines.map((l) => (
          <li key={l.id} className={S.line}>
            <a
              href={`/products/${l.productHandle}`}
              className={`${S.image} ${S.sizes[imageSize] ?? S.sizes.medium}`}
              tabIndex={-1}
            >
              {l.imageUrl ? <img src={l.imageUrl} alt={l.productTitle} loading="lazy" /> : null}
            </a>
            <div className={S.info}>
              <a href={`/products/${l.productHandle}`} className={S.title}>
                {l.productTitle}
              </a>
              {l.variantTitle ? <p className={S.variant}>{l.variantTitle}</p> : null}
              <CartBreak line={l} tier={l.tier} part="chip" />
              {l.preorder ? <span className={S.badge}>{l.preorder.badge}</span> : null}
              {l.preorder?.note ? <p className={S.note}>{l.preorder.note}</p> : null}
              {l.priceChanged ? (
                <p className={S.note} role="status">
                  {view.priceChangedNote}
                </p>
              ) : null}
              <div className={S.actions}>
                <fieldset
                  className={`m-0 p-0 ${S.stepper}`}
                  aria-label={copy.ui.quantity(l.productTitle)}
                >
                  <button
                    type="button"
                    className={`${S.step} ${BK.focus}`}
                    aria-label={copy.ui.decrease}
                    disabled={pending || l.quantity <= 1}
                    onClick={() => handleSet(l.id, l.quantity - 1)}
                  >
                    {soft ? <Icon name="minus" size={16} /> : '−'}
                  </button>
                  <output className={S.qty}>{l.quantity}</output>
                  <button
                    type="button"
                    className={`${S.step} ${BK.focus}`}
                    aria-label={copy.ui.increase}
                    disabled={pending || (l.available > 0 && l.quantity >= l.available)}
                    onClick={() => handleSet(l.id, l.quantity + 1)}
                  >
                    {soft ? <Icon name="plus" size={16} /> : '+'}
                  </button>
                </fieldset>
                <button
                  type="button"
                  className={`${S.remove} ${BK.focus}`}
                  disabled={pending}
                  onClick={() => handleSet(l.id, 0)}
                >
                  {copy.ui.remove}
                </button>
              </div>
            </div>
            <span className={S.price}>
              <CartBreak line={l} tier={l.tier} part="total" />
            </span>
          </li>
        ))}
      </ul>
    </>
  )
}
