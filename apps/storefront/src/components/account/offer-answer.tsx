'use client'

import type { ShopperRequest } from '@commerce/core'
import { useState, useTransition } from 'react'
import { aftercareContent } from '@/data/aftercare'
import { ACCOUNT_CARD, ACCOUNT_CARD_TITLE } from '@/lib/account-classes'
import { answerOfferAction } from '@/lib/aftercare-actions'
import { CK_BUTTON_PRIMARY, CK_BUTTON_SECONDARY } from '@/lib/checkout-classes'
import AccountError from './account-error'

type OfferAnswerProps = {
  requestId: string
  orderNumber: number
  offer: NonNullable<ShopperRequest['offer']>
  /** The day stock is expected, already written out. */
  expected: string | null
}

const copy = aftercareContent.offer

/** The wanted size sold out: what the shop offers instead, and the shopper's yes or no. */
export default function OfferAnswer({ requestId, orderNumber, offer, expected }: OfferAnswerProps) {
  // Hooks
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)

  // Event handlers
  const handleAnswer = (yes: boolean) =>
    start(async () => {
      const r = await answerOfferAction(requestId, orderNumber, yes)
      setError(r?.error ?? null)
    })

  // Render logic
  const said =
    offer.choice === 'variant'
      ? copy.variant(offer.variant ?? '')
      : offer.choice === 'wait'
        ? copy.wait(expected)
        : copy[offer.choice]

  return (
    <section className={ACCOUNT_CARD} aria-labelledby="request-offer">
      <h2 id="request-offer" className={ACCOUNT_CARD_TITLE}>
        {copy.title}
      </h2>
      <p className="text-[0.9375rem]">{said}</p>
      <AccountError message={error} />
      <div className="grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          className={CK_BUTTON_PRIMARY}
          disabled={pending}
          aria-busy={pending || undefined}
          onClick={() => handleAnswer(true)}
        >
          {pending ? copy.sending : copy.yes}
        </button>
        <button
          type="button"
          className={`${CK_BUTTON_SECONDARY} h-13!`}
          disabled={pending}
          onClick={() => handleAnswer(false)}
        >
          {copy.no}
        </button>
      </div>
    </section>
  )
}
