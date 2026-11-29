'use client'

import { cartUpsellDrawerContent as copy } from '../../data/cart-upsell-drawer'
import { useFormatPaise } from '../../money-format'
import { MUTED_TEXT, PRIMARY_BUTTON, SAVE_TEXT } from './cart-upsell-styles'
import type { DrawerData, DrawerLook } from './cart-upsell-types'

type SummaryPart = 'savings' | 'subtotal' | 'trust' | 'paymentIcons' | 'checkout'

type CartDrawerSummaryProps = {
  part: SummaryPart
  data: DrawerData
  footer: DrawerLook['footer']
  /** The checkout link (`/checkout`, with the market prefix). */
  checkoutHref: string
}

/**
 * One footer part, in the order the merchant set: "You save ₹X", the subtotal with each discount
 * and the total, the trust line, payment icons, and Checkout. Every amount is the server's.
 */
export default function CartDrawerSummary({
  part,
  data,
  footer,
  checkoutHref,
}: CartDrawerSummaryProps) {
  // Hooks
  const formatPaise = useFormatPaise()

  // Render logic
  if (part === 'savings') {
    if (data.savingsPaise <= 0) return null
    return (
      <p className={`${SAVE_TEXT} m-0 px-5 pt-3 text-right`}>
        {footer.savingsText.replaceAll('{amount}', formatPaise(data.savingsPaise))}
      </p>
    )
  }
  if (part === 'subtotal') {
    return (
      <div className="flex flex-col gap-1.5 px-5 pt-3">
        {data.discounts.length > 0 ? (
          <div className="flex items-baseline justify-between gap-3">
            <span className={MUTED_TEXT}>{copy.subtotal}</span>
            <span className={`${MUTED_TEXT} tabular-nums`}>{formatPaise(data.subtotalPaise)}</span>
          </div>
        ) : null}
        {data.discounts.map((d) => (
          <div
            key={`${d.label}-${d.code ?? ''}`}
            className="flex items-baseline justify-between gap-3"
          >
            <span className={MUTED_TEXT}>{d.label}</span>
            <span className={`${SAVE_TEXT} tabular-nums`}>
              {d.amountPaise > 0 ? `- ${formatPaise(d.amountPaise)}` : copy.freeShipping}
            </span>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[0.9375rem] font-semibold text-(--cu-ink)">
            {data.discounts.length > 0 ? copy.total : copy.subtotal}
          </span>
          <span className="text-[0.9375rem] font-semibold tabular-nums text-(--cu-ink)">
            {formatPaise(data.totalPaise)}
          </span>
        </div>
        {footer.note ? <p className={`${MUTED_TEXT} m-0`}>{footer.note}</p> : null}
      </div>
    )
  }
  if (part === 'trust') {
    if (!footer.trustText) return null
    return <p className={`${MUTED_TEXT} m-0 px-5 pt-3 text-center`}>{footer.trustText}</p>
  }
  if (part === 'paymentIcons') {
    if (footer.paymentIcons.length === 0) return null
    return (
      <ul className="m-0 flex list-none flex-wrap justify-center gap-1.5 px-5 pt-3">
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
    <div className="px-5 pt-3">
      <a className={PRIMARY_BUTTON} href={checkoutHref}>
        {footer.checkoutText}
        <span aria-hidden="true">·</span>
        <span className="tabular-nums">{formatPaise(data.totalPaise)}</span>
      </a>
    </div>
  )
}
