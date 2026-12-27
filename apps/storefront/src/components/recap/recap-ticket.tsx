'use client'

import type { RecapGift } from '@commerce/core/recap'
import { useState } from 'react'
import type { RecapContent } from '@/data/recap'
import { recapMoney } from '@/lib/recap-format'

type RecapTicketProps = {
  gift: RecapGift
  /** "10% off", already worded. */
  offer: string
  code: string | null
  year: number
  storeName: string
  copy: RecapContent
}

/** The gift card (Figma 8 "10 Thanks"): the offer, and the code in a dashed box with Copy. */
export default function RecapTicket({
  gift,
  offer,
  code,
  year,
  storeName,
  copy,
}: RecapTicketProps) {
  // Hooks
  const [copied, setCopied] = useState(false)

  // Event handlers
  const handleCopy = async () => {
    if (!code) return
    await navigator.clipboard?.writeText(code).catch(() => undefined)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }

  // Render logic
  const t = copy.thanks
  return (
    <div className="w-full max-w-[26rem] rounded-[0.875rem] border border-recap-line bg-recap-panel p-4 lg:p-6">
      <p className="font-recap-body text-[0.6875rem] font-semibold uppercase text-recap-text">
        {storeName}
      </p>
      <p className="mt-5 font-recap-body text-[1.75rem] font-semibold tracking-[-0.03em] text-recap-text">
        {offer}
      </p>
      <p className="font-recap-body text-[0.6875rem] text-recap-muted">
        {t.giftLabel(year)}
        {gift.minSubtotalPaise > 0 ? ` · ${t.over(recapMoney(gift.minSubtotalPaise))}` : ''}
      </p>
      {code ? (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-[0.5rem] border border-dashed border-recap-lilac/60 py-1 pr-1 pl-3">
          <p className="min-w-0 font-mono text-[0.875rem] tracking-[0.08em] text-recap-text wrap-anywhere">
            {code}
          </p>
          <button
            type="button"
            onClick={handleCopy}
            data-recap-stay
            className="min-h-10 rounded-[0.375rem] px-3 font-recap-body text-[0.75rem] font-medium whitespace-nowrap text-recap-lilac touch-manipulation focus-visible:outline-2 focus-visible:outline-recap-lilac"
          >
            <span aria-live="polite">{copied ? t.copied : t.copy}</span>
          </button>
        </div>
      ) : (
        <p className="mt-3 font-recap-body text-[0.8125rem] text-recap-body">{t.codeSoon}</p>
      )}
    </div>
  )
}
