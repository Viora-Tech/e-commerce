'use client'

import CartDrawerLine from './cart-drawer-line'
import type { DrawerActions, DrawerLine, DrawerLook } from './cart-upsell-types'
import { lineKeys } from './drawer-rules'

type CartDrawerLinesProps = {
  lines: readonly DrawerLine[]
  look: DrawerLook
  pending: boolean
  actions: DrawerActions
}

/**
 * The cart's lines, in the order given. Keyed by variant (`lineKeys`), so the line an add drew
 * before the cart answered becomes the cart's real line in place, with no flicker.
 */
export default function CartDrawerLines({ lines, look, pending, actions }: CartDrawerLinesProps) {
  // Render logic
  const keys = lineKeys(lines)

  return (
    // The side padding sits on a div, as on the upsell cards: the storefront's unlayered
    // `ul { padding: 0 }` reset (blocks base.css) beats a layered `px-4`.
    <div className="px-4">
      <ul className="m-0 list-none p-0">
        {lines.map((l, i) => (
          <CartDrawerLine
            key={keys[i]}
            line={l}
            options={look.lineItems}
            compact={look.settings.layout === 'compact'}
            pending={pending}
            onQuantity={actions.onQuantity}
            onSwapVariant={actions.onSwapVariant}
          />
        ))}
      </ul>
    </div>
  )
}
