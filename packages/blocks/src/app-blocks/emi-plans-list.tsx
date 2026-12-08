'use client'

import { useId, useState } from 'react'
import { emiOffersContent as copy } from '../data/emi-offers'
import EmiBankList from './emi-bank-list'
import type { EmiOffersContext, EmiPayChoice, EmiProviderOffer } from './emi-offers-types'
import { type EmiTabId, emiPayChoice, emiTabs, firstTab } from './emi-offers-view'
import EmiPlanRow from './emi-plan-row'
import EmiRazorpayWidget from './emi-razorpay-widget'

type EmiPlansListProps = {
  offer: EmiOffersContext
  /** The sheet is open: Razorpay's widget loads only then. */
  active: boolean
  /** A plan's Buy button: cart, then checkout with this way to pay picked; no buttons without it. */
  onChoose?: ((choice: EmiPayChoice) => void) | undefined
  busy?: boolean | undefined
}

/**
 * The plans sheet's body, split as Razorpay's Affordability Widget splits it: a "Card EMI" tab
 * (Razorpay's banks and tenures; Cashfree's card EMI) and a "Cardless EMI / Pay later" tab
 * (Snapmint by UPI). Each tab only when one of its providers is ready, no tab bar with one.
 * Without Razorpay's bank list, its official widget draws in place of our worked-out rows.
 */
export default function EmiPlansList({ offer, active, onChoose, busy }: EmiPlansListProps) {
  // Hooks
  const [picked, setPicked] = useState<EmiTabId>(firstTab(offer))
  const baseId = useId()

  // Helpers
  const tabId = (id: EmiTabId) => `${baseId}-tab-${id}`
  const chooseFor = (p: EmiProviderOffer) =>
    onChoose ? () => onChoose(emiPayChoice(p.id)) : undefined
  const rows = (p: EmiProviderOffer) => (
    <>
      <ul className="emi-plans__list">
        {p.plans.map((plan) => (
          <EmiPlanRow
            key={plan.months}
            plan={plan}
            pricePaise={offer.amountPaise}
            estimate={p.estimate}
            providerName={copy.providers[p.id]}
            onChoose={chooseFor(p)}
            busy={busy}
          />
        ))}
      </ul>
      {p.estimate ? <p className="emi-plans__note">{copy.estimate}</p> : null}
    </>
  )
  const body = (p: EmiProviderOffer) => {
    if (p.banks && p.banks.length > 0) {
      return (
        <EmiBankList
          provider={p}
          pricePaise={offer.amountPaise}
          onChoose={chooseFor(p)}
          busy={busy}
        />
      )
    }
    if (p.razorpayKeyId) {
      return (
        <EmiRazorpayWidget keyId={p.razorpayKeyId} amountPaise={offer.amountPaise} active={active}>
          {rows(p)}
        </EmiRazorpayWidget>
      )
    }
    return rows(p)
  }
  const group = (p: EmiProviderOffer) => (
    <section key={p.id} className="emi-plans__group" aria-label={copy.providers[p.id]}>
      <div className="emi-plans__head">
        <span className={`emi-mark emi-mark--${p.id}`}>{copy.marks[p.id]}</span>
        {p.id === 'snapmint' ? (
          <span className="emi-mark emi-mark--upi">{copy.marks.upi}</span>
        ) : null}
      </div>
      {body(p)}
    </section>
  )

  // Event handlers
  const handlePick = (id: EmiTabId) => setPicked(id)

  // Early returns
  if (offer.providers.length === 0) return null

  // Render logic
  const tabs = emiTabs(offer)
  const current = tabs.find((t) => t.id === picked) ?? tabs[0]
  const panelId = `${baseId}-panel`
  const groups = current?.providers.map(group)

  return (
    <div className="emi-plans">
      {tabs.length > 1 && current ? (
        <>
          <div className="emi-tabs" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.id}
                id={tabId(t.id)}
                type="button"
                role="tab"
                aria-selected={t.id === current.id}
                aria-controls={panelId}
                className="emi-tabs__tab"
                onClick={() => handlePick(t.id)}
              >
                {copy.tabs[t.id]}
                <small>{copy.tabNotes[t.id]}</small>
              </button>
            ))}
          </div>
          <div
            id={panelId}
            className="emi-plans__panel"
            role="tabpanel"
            aria-labelledby={tabId(current.id)}
          >
            {groups}
          </div>
        </>
      ) : (
        <div className="emi-plans__panel">{groups}</div>
      )}
    </div>
  )
}
