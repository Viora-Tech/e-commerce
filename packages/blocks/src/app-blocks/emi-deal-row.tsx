'use client'

import { useState } from 'react'
import Icon from '../components/icon'
import { emiOffersContent as copy } from '../data/emi-offers'
import type { EmiDealItem } from './emi-offers-types'

type EmiDealRowProps = {
  item: EmiDealItem
}

/** Each kind's mark in the row's tile. */
const ICONS: Record<EmiDealItem['kind'], 'payment' | 'tag' | 'shipping'> = {
  upi: 'payment',
  bank: 'payment',
  code: 'tag',
  automatic: 'tag',
  shipping: 'shipping',
}

/** How long "Copied" stays before the button reads "Copy code" again, in ms. */
const COPIED_MS = 1800

/**
 * One offer in the Offers tab: a mark, the offer ("10% off", "3% off with UPI"), its line
 * ("with code SAVE10 · Save ₹1,100"), and for a code a Copy code button.
 */
export default function EmiDealRow({ item }: EmiDealRowProps) {
  // Hooks
  const [copied, setCopied] = useState(false)

  // Event handlers
  const handleCopy = async () => {
    if (!item.code) return
    try {
      await navigator.clipboard.writeText(item.code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), COPIED_MS)
    } catch {
      // No clipboard (an old browser, a denied permission): the code is on screen to type.
    }
  }

  // Render logic
  return (
    <li className="emi-deal">
      <span className="emi-deal__mark" aria-hidden="true">
        <Icon name={ICONS[item.kind]} size={16} />
      </span>
      <span className="emi-deal__text">
        <span className="emi-deal__title">{item.title}</span>
        {item.detail ? <span className="emi-deal__detail">{item.detail}</span> : null}
      </span>
      {item.code ? (
        <button
          type="button"
          className="emi-deal__copy"
          aria-label={copy.deals.copyLabel(item.code)}
          onClick={handleCopy}
        >
          <span className="emi-deal__code">{item.code}</span>
          <span aria-live="polite">{copied ? copy.deals.copied : copy.deals.copy}</span>
        </button>
      ) : null}
    </li>
  )
}
