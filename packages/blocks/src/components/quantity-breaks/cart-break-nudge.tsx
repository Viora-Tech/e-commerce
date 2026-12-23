'use client'

import { quantityBreaksContent as copy } from '../../data/quantity-breaks'
import { useFormatPaise } from '../../money-format'
import type { CartNudge } from './break-types'

type CartBreakNudgeProps = {
  nudge: CartNudge | null | undefined
  /** Its space to the list; `!` because the themes reset every margin (`* { margin: 0 }`). */
  className?: string | undefined
}

/** "Add 1 more Glasspad and save 15% (Rs. 1,125 off)": the next tier this cart could reach. */
export default function CartBreakNudge({ nudge, className = '' }: CartBreakNudgeProps) {
  // Hooks
  const money = useFormatPaise()

  // Early returns
  if (!nudge) return null

  // Render logic
  const amount = money(nudge.amountPaise)

  return (
    <p
      role="status"
      className={`rounded-(--radius-card,0.75rem) bg-[color-mix(in_srgb,var(--color-success,#1f7a3d)_12%,transparent)] px-4 py-2.5 text-center text-[0.875rem] leading-snug font-medium text-pretty ${className}`}
    >
      {nudge.needed < 1
        ? null
        : nudge.percent === null
          ? copy.nudge(nudge.needed, nudge.product, amount, null)
          : copy.nudge(nudge.needed, nudge.product, `${nudge.percent}%`, amount)}
      {nudge.giftNeeded ? (
        <span className="block">{copy.cartExtra.moreForGift(nudge.giftNeeded)}</span>
      ) : null}
    </p>
  )
}
