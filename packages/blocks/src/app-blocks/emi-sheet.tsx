'use client'

import { useEffect, useId, useState } from 'react'
import { emiOffersContent as copy } from '../data/emi-offers'
import EmiDealsList from './emi-deals-list'
import EmiLogo from './emi-logo'
import { PROVIDER_LOGOS } from './emi-logos'
import type { EmiDealItem, EmiOffersContext, EmiPayChoice } from './emi-offers-types'
import { type EmiBuyBlock, emiBuyChoice, formatRupees } from './emi-offers-view'
import EmiPlansSection from './emi-plans-section'
import {
  defaultPick,
  type EmiPick,
  type EmiSheetTabId,
  type EmiTabId,
  emiTabs,
  gatewaysFine,
  noCostMonthsIn,
  pickedPlan,
  rowGateway,
  rowName,
} from './emi-sheet-view'

type EmiSheetProps = {
  offer: EmiOffersContext
  /** The tab the sheet opens on. */
  startTab: EmiSheetTabId
  /** The EMI plans section to scroll to on opening (card EMI under EMI on UPI); null: the top. */
  focus?: EmiTabId | null | undefined
  /** The Offers tab's rows; none hides the tab. */
  deals: EmiDealItem[]
  /** "Buy with EMI": cart, then checkout with this way to pay; no button without it or `buyBlocked`. */
  onChoose?: ((choice: EmiPayChoice) => void) | undefined
  /** Why the picked variant cannot be bought: the button shows, turned off, with this reason. */
  buyBlocked?: EmiBuyBlock | null | undefined
  busy: boolean
  failed: boolean
}

/** Card EMI sections (Pay in parts and EMI on UPI need no card). */
const isCard = (id: EmiTabId) => id === 'credit' || id === 'debit'

/**
 * The sheet's body and foot (Figma "EMI look v2", 9 Dec 2026): two tabs, EMI plans and Offers (N).
 * EMI plans is one list in sections, EMI on UPI first (Snapmint, only when on), Pay in parts
 * (Velocity, only when on), then Credit card
 * EMI, Debit card EMI and Pay later, each bank or lender with the gateway it comes from, and the
 * fine print naming the store's gateways. The foot stays put under the list: the picked plan, its
 * gateway's mark, a full-width "Buy with EMI" (owner, 22 Dec 2026; off with the reason when the
 * variant cannot be bought) and the fine line. Offers lists the payment offers, discounts and
 * shipping.
 */
export default function EmiSheet({
  offer,
  startTab,
  focus = null,
  deals,
  onChoose,
  buyBlocked = null,
  busy,
  failed,
}: EmiSheetProps) {
  // Hooks
  const [tabId, setTabId] = useState<EmiSheetTabId>(
    emiTabs(offer).length === 0 ? 'offers' : startTab,
  )
  const [pick, setPick] = useState<EmiPick | null>(() => {
    const all = emiTabs(offer)
    return defaultPick(all.find((s) => s.id === focus) ?? all[0])
  })
  const baseId = useId()
  // Opened from the card EMI line: start at Credit card EMI rather than EMI on UPI above it.
  useEffect(() => {
    if (!focus || startTab !== 'plans') return
    document.getElementById(`${baseId}-${focus}`)?.scrollIntoView({ block: 'start' })
  }, [baseId, focus, startTab])

  // Event handlers
  const handleChoose = () => {
    const chosen = pickedPlan(emiTabs(offer), pick)
    const choice = emiBuyChoice(
      chosen?.row.provider.id,
      offer.providers.map((p) => p.id),
    )
    if (choice && onChoose && !buyBlocked) onChoose(choice)
  }

  // Early returns
  const sections = emiTabs(offer)
  if (sections.length === 0 && deals.length === 0) return null

  // Render logic
  const tabs: EmiSheetTabId[] = [
    ...(sections.length > 0 ? (['plans'] as const) : []),
    ...(deals.length > 0 ? (['offers'] as const) : []),
  ]
  const panelId = `${baseId}-panel`
  const display = offer.display
  const showDown = display?.showDownPayment ?? true
  const chosen = pickedPlan(sections, pick)
  const down = chosen && showDown ? chosen.plan.downPaymentPaise : null
  const chosenParts = chosen?.row.provider.id === 'velocity'
  const gateway = chosen ? rowGateway(chosen.row) : null
  const buyShown = Boolean(onChoose) || buyBlocked != null
  const razorpay = offer.providers.some((p) => p.id === 'razorpay')
  const cardFree = sections.some((s) => isCard(s.id) && noCostMonthsIn(s).length > 0)
  const hasCard = sections.some((s) => isCard(s.id))
  const fine = [
    hasCard ? (cardFree ? copy.noteNoCost : copy.noteCard) : null,
    gatewaysFine(offer),
  ].filter(Boolean)

  return (
    <>
      {tabs.length > 1 ? (
        <div className="emi-tabs" role="tablist">
          {tabs.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={id === tabId}
              aria-controls={panelId}
              className="emi-tabs__tab"
              onClick={() => setTabId(id)}
            >
              {copy.tabs[id]}
              {id === 'offers' ? <span className="emi-tabs__count">{deals.length}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
      {tabId === 'offers' ? (
        <div
          key="offers"
          id={panelId}
          className="emi-sheet__body"
          role={tabs.length > 1 ? 'tabpanel' : undefined}
        >
          <EmiDealsList items={deals} />
          <p className="emi-sheet__note">{copy.deals.fine}</p>
        </div>
      ) : (
        <>
          {/* Keyed by tab: a switch starts the list at the top with a quick fade. */}
          <div
            key="plans"
            id={panelId}
            className="emi-sheet__body"
            role={tabs.length > 1 ? 'tabpanel' : undefined}
          >
            {sections.map((section, i) => (
              <EmiPlansSection
                key={section.id}
                section={section}
                id={`${baseId}-${section.id}`}
                pricePaise={offer.amountPaise}
                openFirst={i < 2}
                radioName={`${baseId}-plan`}
                pick={pick}
                onPick={setPick}
                showDownPayment={showDown}
              />
            ))}
            {razorpay && display?.laterAtPayment ? (
              <section className="emi-section" aria-label={copy.sections.later}>
                <h3 className="emi-section__title">{copy.sections.later}</h3>
                <p className="emi-later">
                  <span>{copy.laterAtPayment}</span>
                  <span className="emi-gateway">
                    <img src={PROVIDER_LOGOS.razorpay} alt="" className="emi-gateway__mark" />
                    {copy.via(copy.gateways.razorpay)}
                  </span>
                </p>
              </section>
            ) : null}
            {fine.map((line) => (
              <p key={line} className="emi-sheet__note">
                {line}
              </p>
            ))}
          </div>
          <div className="emi-sheet__foot">
            {chosen && buyShown ? (
              <div className="emi-pick">
                <span className="emi-pick__name">
                  {chosenParts
                    ? copy.pickedParts(rowName(chosen.row), chosen.plan.months)
                    : copy.picked(rowName(chosen.row), chosen.plan.months)}
                  {gateway ? <EmiLogo src={gateway.logo} name={gateway.name} size="xs" /> : null}
                </span>
                <span className="emi-pick__amount">
                  {chosenParts
                    ? copy.pickedPart(formatRupees(chosen.plan.monthlyPaise))
                    : down
                      ? copy.pickedWithNow(
                          formatRupees(down),
                          formatRupees(chosen.plan.monthlyPaise),
                        )
                      : copy.pickedMonthly(formatRupees(chosen.plan.monthlyPaise))}
                </span>
              </div>
            ) : null}
            {buyShown ? (
              <button
                type="button"
                className="emi-pick__buy"
                aria-busy={busy || undefined}
                aria-describedby={buyBlocked ? `${baseId}-blocked` : undefined}
                disabled={busy || !onChoose || Boolean(buyBlocked)}
                onClick={handleChoose}
              >
                {busy ? copy.choosing : copy.buyWithEmi}
              </button>
            ) : null}
            {buyBlocked ? (
              <p id={`${baseId}-blocked`} className="emi-sheet__blocked">
                {copy.buyBlocked[buyBlocked]}
              </p>
            ) : null}
            {failed ? (
              <p className="emi-sheet__error" role="alert">
                {copy.chooseFailed}
              </p>
            ) : null}
            <p className="emi-sheet__fine">{copy.footerCheckout}</p>
          </div>
        </>
      )}
    </>
  )
}
