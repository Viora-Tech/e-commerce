'use client'

import type { PresentmentLine } from '@commerce/money'
import { quantityBreaksContent as copy } from '../../data/quantity-breaks'
import { useFormatCart, useFormatPaise } from '../../money-format'
import type { CartLineBreak } from './break-types'

type CartBreakProps = {
  /** A deal's gift or add-on line carries its mark and the variant's own price (phase 2). */
  line: PresentmentLine & {
    dealExtra?: { kind: 'gift' | 'addon' } | null | undefined
    listPricePaise?: number | undefined
  }
  /** The tier this line's items reached; null or unset draws the plain line total. */
  tier: CartLineBreak | null | undefined
  /** `chip`: "2 items · Save 10%" for under the name. `total`: the line's price, the old one struck. */
  part: 'chip' | 'total'
  /** Where it stands: on a page of the theme, or the checkout's own colours. */
  on?: 'page' | 'checkout' | undefined
}

const CHIP =
  'inline-flex w-fit max-w-full items-center rounded-full px-2 py-0.5 text-[0.75rem] leading-snug font-semibold tabular-nums'
const COLOURS = {
  page: 'bg-[color-mix(in_srgb,var(--color-success,#1f7a3d)_14%,transparent)] text-[color-mix(in_srgb,var(--color-success,#1f7a3d)_45%,currentColor)]',
  checkout:
    'bg-[color-mix(in_srgb,#1f7a3d_14%,transparent)] text-[color-mix(in_srgb,#1f7a3d_45%,currentColor)]',
}

/** A gift or add-on chip: the theme's accent, not the saving green. */
const EXTRA = {
  page: 'bg-[color-mix(in_srgb,var(--color-primary,#7c3aed)_18%,transparent)] text-[color-mix(in_srgb,var(--color-primary,#7c3aed)_55%,currentColor)]',
  checkout:
    'bg-[color-mix(in_srgb,var(--ck-accent,#7c3aed)_18%,transparent)] text-[color-mix(in_srgb,var(--ck-accent,#7c3aed)_55%,currentColor)]',
}

/**
 * A cart line inside a quantity break: the chip saying how many items share the tier and what it
 * saves, or the line's price with the usual one struck through. The saving is this line's share
 * of the deal, worked out by the cart's discount (`lib/discount-view.ts`); nothing is priced here.
 */
export default function CartBreak({ line, tier, part, on = 'page' }: CartBreakProps) {
  // Hooks
  const cart = useFormatCart()
  const money = useFormatPaise()

  // Early returns
  const extra = line.dealExtra?.kind
  if (extra && part === 'chip') {
    // "Free gift" or "Add-on price", and under a gift that it leaves below the tier.
    return (
      <span className="flex flex-col gap-0.5">
        <span className={`${CHIP} ${EXTRA[on]}`}>
          {extra === 'gift' ? copy.cartExtra.giftChip : copy.cartExtra.addonChip}
        </span>
        {extra === 'gift' ? (
          <span className="text-[0.75rem] opacity-70">{copy.cartExtra.giftNote}</span>
        ) : null}
      </span>
    )
  }
  if (extra) {
    const usual = (line.listPricePaise ?? line.unitPricePaise) * line.quantity
    return (
      <span className="flex flex-col items-end gap-0.5">
        <span className={extra === 'gift' ? 'uppercase' : undefined}>
          {extra === 'gift' ? copy.cartExtra.free : cart.line(line)}
        </span>
        {usual > line.linePaise ? (
          <s className="text-[0.8125rem] font-normal opacity-70">
            <span className="sr-only">{copy.wasPrice} </span>
            {money(usual)}
          </s>
        ) : null}
      </span>
    )
  }
  if (!tier) return part === 'total' ? cart.line(line) : null

  // Render logic
  if (part === 'chip') {
    const saved = tier.percent === null ? money(tier.groupSavedPaise) : `${tier.percent}%`
    return <span className={`${CHIP} ${COLOURS[on]}`}>{copy.chip(tier.items, saved)}</span>
  }
  return (
    <span className="flex flex-col items-end gap-0.5">
      <span>{cart.cart(line.linePaise - tier.savedPaise, [line], line.linePaise)}</span>
      <s className="text-[0.8125rem] font-normal opacity-70">
        <span className="sr-only">{copy.wasPrice} </span>
        {cart.line(line)}
      </s>
    </span>
  )
}
