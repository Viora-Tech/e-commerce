'use client'

import type { ReactNode } from 'react'
import { kitProductContent as copy } from '../../../data/kit-added/product'
import BlocksCardHint from '../../blocks-theme/blocks-card-hint'
import { useBuyState } from '../../blocks-theme/use-buy-state'
import ProductPaymentSignals from '../../product-payment-signals'
import { LIT_UPI } from '../product-page-styles'

export type KitProductUpiProps = {
  /** Shown as written when the discount is too small to change the price. */
  note: string
  /** The sheet that explains it: its title and steps (sanitised rich text), and a help link. */
  heading: string
  body: ReactNode
  helpLabel: string
  helpLink: string
  /** The editor's preview, where the store's own discount is not read. */
  previewPercent: number
  editing: boolean
}

/**
 * "₹X with UPI" under the price, at the store's own UPI discount (the price checkout charges,
 * `upiPricePaise`), opening a sheet with the steps. Nothing when the store has no such
 * discount, or when there is nothing to pay yet.
 */
export default function KitProductUpi({
  note,
  heading,
  body,
  helpLabel,
  helpLink,
  previewPercent,
  editing,
}: KitProductUpiProps) {
  // Hooks
  const { variant, launching, selling } = useBuyState()

  // Early returns
  const discount = selling ? (selling.upiDiscount ?? null) : undefined
  if (!editing && !selling) return null
  if (discount === null || (discount && discount.value >= 0))
    return editing ? <BlocksCardHint text={copy.hints.upi} /> : null
  if (launching || !variant?.purchasable || variant.pricePaise == null) return null

  return (
    <div className={`w-full ${LIT_UPI}`}>
      <ProductPaymentSignals
        note={note}
        pricePaise={variant.pricePaise}
        upiPercent={previewPercent}
        upiPrice
        heading={heading}
        body={body}
        supportLabel={helpLabel}
        supportUrl={helpLink}
        upiDiscount={discount}
      />
    </div>
  )
}
