'use client'

import { cartUpsellDrawerContent as copy } from '../../data/cart-upsell-drawer'
import { useFormatPaise } from '../../money-format'
import Icon from '../icon'
import { CHIP, MUTED_TEXT, PRIMARY_BUTTON, SAVE_TEXT } from './cart-upsell-styles'
import type { DrawerData, DrawerLook } from './cart-upsell-types'

type SummaryPart = 'savings' | 'subtotal' | 'trust' | 'paymentIcons' | 'checkout'

type CartDrawerSummaryProps = {
  part: SummaryPart
  data: DrawerData
  footer: DrawerLook['footer']
  /** The checkout link (`/checkout`, with the market prefix). */
  checkoutHref: string
  /** Checkout's part draws the Cart summary note under the discounts, above the button. */
  withNote?: boolean | undefined
}

/**
 * One footer part (`footerSections` orders them): "You save ₹X", the Cart summary note,
 * the trust line, payment icons, and Checkout with each discount in force just above it
 * (Upcart's "Discounts [code] - ₹X" row), then the note right above the button (`withNote`).
 * Every amount is the server's. The footer spaces them.
 */
export default function CartDrawerSummary({
  part,
  data,
  footer,
  checkoutHref,
  withNote = false,
}: CartDrawerSummaryProps) {
  // Hooks
  const formatPaise = useFormatPaise()

  // Render logic
  if (part === 'savings') {
    if (data.savingsPaise <= 0) return null
    return (
      <p className={`${SAVE_TEXT} m-0 text-right`}>
        {footer.savingsText.replaceAll('{amount}', formatPaise(data.savingsPaise))}
      </p>
    )
  }
  if (part === 'subtotal') {
    // Only the note: the Checkout button already shows the total, so no second amount row.
    if (!footer.note) return null
    return <p className={`${MUTED_TEXT} m-0`}>{footer.note}</p>
  }
  if (part === 'trust') {
    if (!footer.trustText) return null
    return <p className={`${MUTED_TEXT} m-0 text-center`}>{footer.trustText}</p>
  }
  if (part === 'paymentIcons') {
    if (footer.paymentIcons.length === 0) return null
    return (
      <ul className="m-0 flex list-none flex-wrap justify-center gap-1.5 p-0">
        {footer.paymentIcons.map((p) => (
          <li
            key={p}
            className="rounded-[0.25rem] border border-(--cu-line) px-1.5 py-0.5 text-[0.6875rem] font-semibold text-(--cu-muted)"
          >
            {copy.paymentIcons[p] ?? p}
          </li>
        ))}
      </ul>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      {data.discounts.map((d) => (
        <div key={`${d.label}-${d.code ?? ''}`} className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 items-center gap-2 text-[0.8125rem] text-(--cu-ink)">
            {copy.discounts}
            <span className={`${CHIP} min-w-0 rounded-[0.25rem]! bg-(--cu-surface)!`}>
              <Icon name="tag" size={12} />
              <span className="truncate">{d.code ?? d.label}</span>
            </span>
          </span>
          <span className="text-[0.8125rem] tabular-nums text-(--cu-ink)">
            {d.amountPaise > 0 ? `- ${formatPaise(d.amountPaise)}` : copy.free}
          </span>
        </div>
      ))}
      {withNote && footer.note ? <p className={`${MUTED_TEXT} m-0`}>{footer.note}</p> : null}
      <a className={PRIMARY_BUTTON} href={checkoutHref}>
        {footer.checkoutText}
        <span aria-hidden="true">•</span>
        <span className="tabular-nums" data-cu-total="">
          {formatPaise(data.totalPaise)}
        </span>
      </a>
    </div>
  )
}
