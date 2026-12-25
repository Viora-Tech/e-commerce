'use client'

import type { RecapGift } from '@commerce/core/recap'
import { useState } from 'react'
import type { RecapContent } from '@/data/recap'
import { recapDay, recapMoney } from '@/lib/recap-format'

type RecapTicketProps = {
  gift: RecapGift
  code: string | null
  endsOn: string
  oneOrder: boolean
  copy: RecapContent
}

/** The gold coupon ticket (Figma "Ticket"): the offer, its terms and the code with Copy. */
export default function RecapTicket({ gift, code, endsOn, oneOrder, copy }: RecapTicketProps) {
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
  const offer =
    gift.kind === 'percent' ? t.percent(gift.percent) : t.amount(recapMoney(gift.amountPaise))
  const min = gift.minSubtotalPaise > 0 ? recapMoney(gift.minSubtotalPaise) : null

  return (
    <div className="rounded-[1.5rem] bg-linear-to-b from-recap-gold-soft to-recap-gold p-px shadow-[0_1.5rem_3rem_rgba(240,198,116,0.12)]">
      <div className="rounded-[calc(1.5rem-1px)] bg-linear-to-b from-[#2b1846] to-[#160d24] p-5">
        <p className="text-[0.625rem] font-semibold uppercase tracking-[0.22em] text-recap-gold">
          {oneOrder ? t.giftLabelOne : t.giftLabel}
        </p>
        <p className="mt-1 bg-linear-to-b from-[#ffe7b0] to-recap-gold bg-clip-text font-recap-display text-[2.75rem] font-black leading-none tracking-[-0.03em] text-transparent">
          {offer}
        </p>
        <p className="mt-1 text-[0.75rem] text-recap-muted">
          {t.terms(min, recapDay(endsOn, true))}
        </p>
        <div className="my-4 border-t border-dashed border-recap-gold/35" />
        {code ? (
          <div className="flex items-center justify-between gap-3">
            <p className="font-recap-body text-[1.125rem] font-bold tracking-[0.18em] text-recap-text">
              {code}
            </p>
            <button
              type="button"
              onClick={handleCopy}
              data-recap-stay
              className="rounded-full border border-recap-gold/50 px-3.5 py-1.5 text-[0.75rem] font-semibold text-recap-gold transition-colors hover:bg-recap-gold/10 focus-visible:outline-2 focus-visible:outline-recap-gold"
            >
              <span aria-live="polite">{copied ? t.copied : t.copy}</span>
            </button>
          </div>
        ) : (
          <p className="text-[0.8125rem] text-recap-muted">{t.codeSoon}</p>
        )}
      </div>
    </div>
  )
}
