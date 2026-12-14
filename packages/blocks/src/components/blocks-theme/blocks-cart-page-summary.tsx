'use client'

import { blocksCartContent as copy } from '../../data/blocks-theme-cart'
import type { BlocksCartView } from '../../types'
import Money from '../money'
import { SUMMARY } from './blocks-cart-styles'

type BlocksCartPageSummaryProps = { view: BlocksCartView }

/** Subtotal, the applied discount, shipping, the total and the tax note. */
export default function BlocksCartPageSummary({ view }: BlocksCartPageSummaryProps) {
  // Early returns
  if (view.lines.length === 0) return null

  // Render logic
  const priced = { lines: view.lines, subtotalPaise: view.subtotalPaise }

  return (
    <dl className={SUMMARY.root} data-slot="cart-summary">
      <div className={SUMMARY.row}>
        <dt>{copy.ui.subtotal}</dt>
        <dd className={`m-0 ${SUMMARY.value}`}>
          <Money paise={view.subtotalPaise} cart={priced} />
        </dd>
      </div>
      {view.discount ? (
        <div className={SUMMARY.row}>
          <dt>{view.discount.label}</dt>
          <dd className={`m-0 ${SUMMARY.value}`}>
            −<Money paise={view.discount.paise} />
          </dd>
        </div>
      ) : null}
      <div className={SUMMARY.row}>
        <dt>{copy.ui.shipping}</dt>
        <dd className={`m-0 ${SUMMARY.value}`}>{view.shippingLabel}</dd>
      </div>
      <div className={SUMMARY.total}>
        <dt>{copy.ui.total}</dt>
        <dd className="m-0">
          <Money paise={view.totalPaise} cart={priced} />
        </dd>
      </div>
      <p className={SUMMARY.tax}>{view.taxNote}</p>
    </dl>
  )
}
