'use client'

import type { ReactNode } from 'react'
import EmiOffersBlock from '../../app-blocks/emi-offers-block'
import { blocksCartContent as copy } from '../../data/blocks-theme-cart'
import type { BlocksCartView } from '../../types'
import Money from '../money'
import { SUMMARY_EXTRA, SUMMARY_LARGE } from './blocks-cart-look-styles'
import BlocksCartPageFree from './blocks-cart-page-free'
import { SUMMARY } from './blocks-cart-styles'

type BlocksCartPageSummaryProps = {
  view: BlocksCartView
  /** `large`: roomier rows for a card of its own. */
  look?: 'plain' | 'large' | undefined
  /** The storefront's discount code field, drawn over the rows. */
  code?: ReactNode
  showFree?: boolean | undefined
  showUpi?: boolean | undefined
  showEmi?: boolean | undefined
}

/**
 * Subtotal, the applied discount, shipping, the total and the tax note; when asked for, the code
 * field over them, the free shipping bar, the price by UPI and the EMI line.
 */
export default function BlocksCartPageSummary({
  view,
  look = 'plain',
  code,
  showFree = false,
  showUpi = false,
  showEmi = false,
}: BlocksCartPageSummaryProps) {
  // Early returns
  if (view.lines.length === 0) return null

  // Render logic
  const S = look === 'large' ? SUMMARY_LARGE : SUMMARY
  const priced = { lines: view.lines, subtotalPaise: view.subtotalPaise }

  // The lines that go between the total and the tax note are no rows of the list.
  const extras = Boolean(code) || showUpi || showEmi
  const rows = (
    <dl className={S.root} data-slot="cart-summary">
      <div className={S.row}>
        <dt>{copy.ui.subtotal}</dt>
        <dd className={`m-0 ${S.value}`}>
          <Money paise={view.subtotalPaise} cart={priced} />
        </dd>
      </div>
      {view.discount ? (
        <div className={S.row}>
          <dt>{view.discount.label}</dt>
          <dd className={`m-0 ${S.value}`}>
            −<Money paise={view.discount.paise} />
          </dd>
        </div>
      ) : null}
      <div className={S.row}>
        <dt>{copy.ui.shipping}</dt>
        <dd className={`m-0 ${S.value}`}>{view.shippingLabel}</dd>
      </div>
      {showFree && view.freeShippingPaise !== null ? (
        <div>
          <dt className="sr-only">{copy.ui.progress}</dt>
          <dd className="m-0">
            <BlocksCartPageFree view={view} />
          </dd>
        </div>
      ) : null}
      <div className={S.total}>
        <dt>{copy.ui.total}</dt>
        <dd className="m-0">
          <Money paise={view.totalPaise} cart={priced} />
        </dd>
      </div>
      {extras ? null : <p className={S.tax}>{view.taxNote}</p>}
    </dl>
  )

  return extras ? (
    <div className="flex w-full flex-col gap-4">
      {code ? <div className={SUMMARY_EXTRA.code}>{code}</div> : null}
      {rows}
      {showUpi && view.upi ? (
        <p className={`m-0 ${SUMMARY_EXTRA.upi}`}>
          <span>
            {copy.ui.upiPay} <Money paise={view.upi.totalPaise} /> {copy.ui.upiWith}
          </span>
          <span>
            {copy.ui.upiSave} <Money paise={view.upi.savePaise} />
          </span>
        </p>
      ) : null}
      {showEmi && view.emi ? <EmiOffersBlock context={view.emi} layout="line" /> : null}
      <p className={S.tax}>{view.taxNote}</p>
    </div>
  ) : (
    rows
  )
}
