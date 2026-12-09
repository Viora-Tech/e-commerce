'use client'

import { useState } from 'react'
import Icon from '../components/icon'
import { emiOffersContent as copy } from '../data/emi-offers'
import type { EmiDealItem } from './emi-offers-types'
import { formatRupees } from './emi-offers-view'

type EmiDealRowProps = {
  item: EmiDealItem
}

/** Each kind's mark in the row's tile: a word or sign, else an icon. */
const MARKS: Record<EmiDealItem['kind'], { text: string } | { icon: 'payment' | 'shipping' }> = {
  upi: { text: 'UPI' },
  bank: { icon: 'payment' },
  code: { text: '#' },
  automatic: { text: '%' },
  shipping: { icon: 'shipping' },
}

/** How long "Copied" stays before the button reads "Copy code" again, in ms. */
const COPIED_MS = 1800

/**
 * One offer in the Offers tab (Figma "EMI look v2", 9 Dec 2026): a mark, the offer ("₹500 off with
 * UPI", "₹750 off"), its line ("with code MOUSE750 · On orders above ₹20,000"), what it saves on
 * this price as a chip, and for a code the code in a dashed box with a Copy code button.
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
  const mark = MARKS[item.kind]

  return (
    <li className={`emi-deal emi-deal--${item.kind}`}>
      <div className="emi-deal__main">
        <span className="emi-deal__mark" aria-hidden="true">
          {'text' in mark ? mark.text : <Icon name={mark.icon} size={16} />}
        </span>
        <span className="emi-deal__text">
          <span className="emi-deal__title">{item.title}</span>
          {item.detail ? <span className="emi-deal__detail">{item.detail}</span> : null}
        </span>
        {item.savingPaise ? (
          <span className="emi-badge emi-badge--good">
            {copy.deals.save(formatRupees(item.savingPaise))}
          </span>
        ) : null}
      </div>
      {item.code ? (
        <div className="emi-deal__code-row">
          <span className="emi-deal__code">{item.code}</span>
          <button
            type="button"
            className="emi-deal__copy"
            aria-label={copy.deals.copyLabel(item.code)}
            onClick={handleCopy}
          >
            <span aria-live="polite">{copied ? copy.deals.copied : copy.deals.copy}</span>
          </button>
        </div>
      ) : null}
    </li>
  )
}
