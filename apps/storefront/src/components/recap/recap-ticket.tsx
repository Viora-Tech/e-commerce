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

/** The violet gift card (Figma 7b "Thanks"): the offer, the code with Copy, then its terms. */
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
    <div className="relative overflow-hidden rounded-[0.875rem] bg-recap-violet p-4 lg:p-5">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 right-0 w-[40%] bg-[repeating-linear-gradient(115deg,transparent_0_0.75rem,rgba(11,10,15,0.16)_0.75rem_1.375rem)] [clip-path:polygon(30%_0,100%_0,100%_100%,0_100%)]"
      />
      <div className="relative">
        <p className="font-recap-label text-[0.6875rem] font-bold uppercase tracking-[0.1em] text-recap-text/85">
          {oneOrder ? t.giftLabelOne : t.giftLabel}
        </p>
        <p className="mt-1 font-recap-display text-[2.75rem] font-black italic uppercase leading-none tracking-[-0.02em] text-recap-text lg:text-[3.25rem]">
          {offer}
        </p>
        {code ? (
          <div className="mt-3 flex items-stretch gap-2">
            <p className="flex min-w-0 flex-1 items-center rounded-[0.375rem] bg-recap-ink px-3 py-2 font-recap-label text-[1rem] font-bold tracking-[0.08em] text-recap-text wrap-anywhere">
              {code}
            </p>
            <button
              type="button"
              onClick={handleCopy}
              data-recap-stay
              className="min-h-11 rounded-[0.375rem] bg-white px-4 font-recap-label text-[0.8125rem] font-bold uppercase tracking-[0.1em] whitespace-nowrap text-recap-ink touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-recap-cyan"
            >
              <span aria-live="polite">{copied ? t.copied : t.copy}</span>
            </button>
          </div>
        ) : (
          <p className="mt-3 font-recap-body text-[0.8125rem] text-recap-text/85">{t.codeSoon}</p>
        )}
        <p className="mt-2 font-recap-body text-[0.6875rem] text-recap-text/85">
          {t.terms(min, recapDay(endsOn, true))}
        </p>
      </div>
    </div>
  )
}
