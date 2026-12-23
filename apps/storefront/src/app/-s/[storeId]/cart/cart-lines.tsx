'use client'

import { QuantityInput } from '@commerce/blocks'
import { CartBreak, type CartLineBreak } from '@commerce/blocks/quantity-breaks'
import type { CartLineView } from '@commerce/core'
import { type CSSProperties, useTransition } from 'react'
import { cartContent as content } from '@/data/cart'
import { setQuantityAction } from '@/lib/cart-actions'
import { lineThumb } from '@/lib/line-thumb'

/** A pre-order campaign's badge colours (#144), already checked as hex; the theme's without. */
function badgeLook(l: CartLineView): { className: string; style: CSSProperties | undefined } {
  const c = l.preorderColours
  if (!c?.badgeBackground && !c?.badgeText) return { className: '', style: undefined }
  return {
    className: [
      c.badgeBackground ? 'bg-(--preorder-badge-bg)' : '',
      c.badgeText ? 'text-(--preorder-badge-text)' : '',
    ].join(' '),
    style: {
      ...(c.badgeBackground ? { '--preorder-badge-bg': c.badgeBackground } : {}),
      ...(c.badgeText ? { '--preorder-badge-text': c.badgeText } : {}),
    } as CSSProperties,
  }
}

/**
 * Figma Pages · Cart (704:117993): each line is the thumbnail, the name and variant over the
 * quantity stepper and Remove, and the line total at the right; hairlines between lines.
 */
export default function CartLines({
  lines,
  breaks = {},
  priceChangedNote,
}: {
  lines: CartLineView[]
  /** The quantity break each line reached, by line id. */
  breaks?: Record<string, CartLineBreak> | undefined
  /** The note under a line whose price went up since it was added, in the shopper's language. */
  priceChangedNote: string
}) {
  // Hooks
  const [pending, start] = useTransition()

  // Helpers
  const set = (lineId: string, qty: number) => start(() => setQuantityAction(lineId, qty))

  return (
    <ul className="cart-items__list" aria-busy={pending}>
      {lines.map((l) => (
        <li key={l.id} className="cart-line">
          <a href={`/products/${l.productHandle}`} className="cart-line__image-link">
            {l.imageUrl ? (
              // biome-ignore lint/performance/noImgElement: Zero Drift markup, CDN thumbnail.
              <img
                className="cart-line__image"
                src={lineThumb(l) ?? l.imageUrl}
                alt=""
                width={120}
                height={120}
              />
            ) : (
              <span className="cart-line__image" />
            )}
          </a>
          <div className="cart-line__info">
            <a href={`/products/${l.productHandle}`} className="cart-line__title">
              {l.productTitle}
            </a>
            {l.variantTitle !== 'Default' ? (
              <p className="cart-line__variant">{l.variantTitle}</p>
            ) : null}
            <CartBreak line={l} tier={breaks[l.id]} part="chip" />
            {l.preorder ? (
              <span
                className={`cart-line__preorder-badge ${badgeLook(l).className}`}
                style={badgeLook(l).style}
              >
                {l.preorderBadge ?? content.preorder}
              </span>
            ) : null}
            {l.preorderNote ? <p className="cart-line__preorder-note">{l.preorderNote}</p> : null}
            {l.saleEndedFromPaise ? (
              <p className="cart-line__preorder-note" role="status">
                {priceChangedNote}
              </p>
            ) : null}
            <div className="cart-line__actions">
              <QuantityInput
                value={l.quantity}
                onChange={(n) => set(l.id, n)}
                min={1}
                // A deal's gift or add-on keeps the quantity the deal gives.
                max={l.dealExtra ? l.quantity : l.available}
                disabled={pending}
                className="cart-line__quantity"
              />
              <button type="button" className="cart-line__remove" onClick={() => set(l.id, 0)}>
                {content.remove}
              </button>
            </div>
          </div>
          <span className="cart-line__total-price">
            <CartBreak line={l} tier={breaks[l.id]} part="total" />
          </span>
        </li>
      ))}
    </ul>
  )
}
