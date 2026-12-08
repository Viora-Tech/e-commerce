'use client'

import { useId, useState } from 'react'
import Icon from '../components/icon'
import { emiOffersContent as copy } from '../data/emi-offers'
import type { EmiProviderOffer } from './emi-offers-types'
import { bankGroups, bankName, formatRupees } from './emi-offers-view'
import EmiPlanRow from './emi-plan-row'

type EmiBankListProps = {
  /** Razorpay with its banks read from Razorpay's own plans. */
  provider: EmiProviderOffer
  pricePaise: number
  /** Puts the item in the cart and opens checkout with card EMI picked; no buttons without it. */
  onChoose?: (() => void) | undefined
  busy?: boolean | undefined
}

type CardKind = 'credit' | 'debit'

/** Credit card EMI first, as Razorpay lists it; debit when a store has only that. */
function firstKind(provider: EmiProviderOffer): CardKind {
  return provider.banks?.some((b) => !b.debit) ? 'credit' : 'debit'
}

/**
 * Card EMI as Razorpay's Affordability Widget lays it out: Credit card / Debit card, then the
 * banks (name and "from ₹X/month"), each opening to its tenures with the monthly amount,
 * interest at the bank's rate and the total. One bank open at a time (`<details name>`).
 */
export default function EmiBankList({ provider, pricePaise, onChoose, busy }: EmiBankListProps) {
  // Hooks
  const [kind, setKind] = useState<CardKind>(() => firstKind(provider))
  const accordion = useId()

  // Event handlers
  const handleKind = (next: CardKind) => setKind(next)

  // Render logic
  const groups = bankGroups(provider)
  const kinds = (['credit', 'debit'] as const).filter((k) => groups[k].length > 0)
  const banks = groups[kind]
  const providerName = copy.providers[provider.id]

  return (
    <div className="emi-banks">
      {kinds.length > 1 ? (
        <div className="emi-seg">
          {kinds.map((k) => (
            <button
              key={k}
              type="button"
              className="emi-seg__item"
              aria-pressed={k === kind}
              onClick={() => handleKind(k)}
            >
              {copy.cardKinds[k]}
            </button>
          ))}
        </div>
      ) : null}
      {banks.map((bank, i) => (
        <details key={bank.code} className="emi-bank" name={accordion} open={i === 0}>
          <summary className="emi-bank__head">
            <span className="emi-bank__name">{bankName(bank.code)}</span>
            <span className="emi-bank__from">{copy.bankFrom(formatRupees(bank.monthlyPaise))}</span>
            <Icon name="chevron-down" size={16} />
          </summary>
          <ul className="emi-plans__list">
            {bank.plans.map((plan) => (
              <EmiPlanRow
                key={plan.months}
                plan={plan}
                pricePaise={pricePaise}
                estimate={false}
                providerName={providerName}
                onChoose={onChoose}
                busy={busy}
              />
            ))}
          </ul>
        </details>
      ))}
    </div>
  )
}
