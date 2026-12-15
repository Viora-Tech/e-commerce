'use client'

import { blocksCartContent as copy } from '../../data/blocks-theme-cart'
import { useFormatPaise } from '../../money-format'
import type { BlocksCartView } from '../../types'
import { FREE } from './blocks-cart-styles'

type BlocksCartPageFreeProps = { view: BlocksCartView }

/** "Add ₹X more for free shipping" over a bar, once the store has a free shipping threshold. */
export default function BlocksCartPageFree({ view }: BlocksCartPageFreeProps) {
  // Hooks
  const formatPaise = useFormatPaise()

  // Early returns
  const threshold = view.freeShippingPaise
  if (threshold === null || view.lines.length === 0) return null

  // Render logic
  const remaining = Math.max(0, threshold - view.totalPaise)
  const percent = threshold > 0 ? Math.min(100, (view.totalPaise / threshold) * 100) : 100

  return (
    <div className={FREE.root} data-slot="free-shipping">
      <p className={FREE.text}>
        {remaining > 0 ? copy.ui.remaining(formatPaise(remaining)) : copy.ui.unlocked}
      </p>
      <div
        className={FREE.track}
        role="progressbar"
        aria-label={copy.ui.progress}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
      >
        <div className={FREE.bar} style={{ width: `${percent}%` }} />
      </div>
    </div>
  )
}
