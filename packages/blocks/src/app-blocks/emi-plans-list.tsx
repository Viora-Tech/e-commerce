'use client'

import { useId, useState } from 'react'
import { emiOffersContent as copy } from '../data/emi-offers'
import type { EmiOffersContext, EmiProviderOffer } from './emi-offers-types'
import { type EmiTabId, emiTabs, firstTab } from './emi-offers-view'
import EmiPlanRow from './emi-plan-row'
import EmiRazorpayWidget from './emi-razorpay-widget'

type EmiPlansListProps = {
  offer: EmiOffersContext
  /** The sheet is open: Razorpay's widget loads only then. */
  active: boolean
}

/**
 * The plans sheet's body: a "UPI / Debit card" tab (Snapmint) and a "Credit card" tab (Razorpay,
 * Cashfree), each tab only when one of its providers is ready, and no tab bar when there is one.
 * Razorpay's official widget replaces our rows when it draws (`emi-razorpay-widget.tsx`).
 */
export default function EmiPlansList({ offer, active }: EmiPlansListProps) {
  // Hooks
  const [picked, setPicked] = useState<EmiTabId>(firstTab(offer))
  const baseId = useId()

  // Helpers
  const tabId = (id: EmiTabId) => `${baseId}-tab-${id}`
  const rows = (p: EmiProviderOffer) => (
    <>
      <ul className="emi-plans__list">
        {p.plans.map((plan) => (
          <EmiPlanRow
            key={plan.months}
            plan={plan}
            pricePaise={offer.amountPaise}
            estimate={p.estimate}
          />
        ))}
      </ul>
      {p.estimate ? <p className="emi-plans__note">{copy.estimate}</p> : null}
    </>
  )
  const group = (p: EmiProviderOffer) => (
    <section key={p.id} className="emi-plans__group" aria-label={copy.providers[p.id]}>
      <div className="emi-plans__head">
        <span className={`emi-mark emi-mark--${p.id}`}>{copy.marks[p.id]}</span>
      </div>
      {p.razorpayKeyId ? (
        <EmiRazorpayWidget keyId={p.razorpayKeyId} amountPaise={offer.amountPaise} active={active}>
          {rows(p)}
        </EmiRazorpayWidget>
      ) : (
        rows(p)
      )}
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
                <small>{t.providers.map((p) => copy.providers[p.id]).join(', ')}</small>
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
