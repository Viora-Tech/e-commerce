'use client'

import { useId, useState } from 'react'
import { emiOffersContent as copy } from '../data/emi-offers'
import type { EmiOffersContext, EmiPayChoice } from './emi-offers-types'
import { emiPayChoice, formatRupees } from './emi-offers-view'
import EmiRazorpayWidget from './emi-razorpay-widget'
import EmiRow from './emi-row'
import {
  defaultPick,
  type EmiPick,
  type EmiTab,
  type EmiTabId,
  emiTabs,
  noCostMonthsIn,
  pickedPlan,
  ROWS_SHOWN,
  rowName,
} from './emi-sheet-view'

type EmiSheetProps = {
  offer: EmiOffersContext
  /** The tab the sheet opens on. */
  startTab: EmiTabId
  /** "Buy with this plan": cart, then checkout with this way to pay; no button without it. */
  onChoose?: ((choice: EmiPayChoice) => void) | undefined
  busy: boolean
  failed: boolean
}

/** "3 and 6", "3, 6 and 9". */
function listMonths(months: number[]): string {
  if (months.length < 2) return months.join('')
  return `${months.slice(0, -1).join(', ')} and ${months[months.length - 1]}`
}

/**
 * The plans sheet's body and foot (Figma "EMI · Redesign" 2a, 2b): the tabs (Credit card EMI,
 * Debit card EMI, Cardless & Pay later; only those with plans), the banks or lenders of the open
 * tab (four, then "Show N more banks"), a note on fees, and at the bottom the picked plan with
 * "Buy with this plan". Razorpay without its bank list falls back to Razorpay's own widget.
 */
export default function EmiSheet({ offer, startTab, onChoose, busy, failed }: EmiSheetProps) {
  // Hooks
  const [tabId, setTabId] = useState<EmiTabId>(startTab)
  const [pick, setPick] = useState<EmiPick | null>(() => {
    const all = emiTabs(offer)
    return defaultPick(all.find((t) => t.id === startTab) ?? all[0])
  })
  const [showAll, setShowAll] = useState(false)
  const baseId = useId()

  // Helpers
  const tabOf = (id: EmiTabId): EmiTab | undefined => {
    const all = emiTabs(offer)
    return all.find((t) => t.id === id) ?? all[0]
  }

  // Event handlers
  const handleTab = (id: EmiTabId) => {
    setTabId(id)
    setShowAll(false)
    setPick(defaultPick(tabOf(id)))
  }
  const handleChoose = () => {
    const chosen = pickedPlan(tabOf(tabId), pick)
    if (chosen && onChoose) onChoose(emiPayChoice(chosen.row.provider.id))
  }

  // Early returns
  if (emiTabs(offer).length === 0) return null

  // Render logic
  const tabs = emiTabs(offer)
  const tab = tabOf(tabId) as EmiTab
  const rows = showAll ? tab.rows : tab.rows.slice(0, ROWS_SHOWN)
  const hidden = tab.rows.length - rows.length
  const freeMonths = tab.id === 'cardless' ? [] : noCostMonthsIn(tab)
  const chosen = pickedPlan(tab, pick)
  const display = offer.display
  const showDown = display?.showDownPayment ?? true
  const group = `${baseId}-rows`
  const panelId = `${baseId}-panel`
  const note =
    tab.id === 'cardless' ? null : freeMonths.length > 0 ? copy.noteNoCost : copy.noteCard
  const widgetKey = tab.rows.length === 1 ? tab.rows[0]?.provider : null
  const useWidget =
    widgetKey?.id === 'razorpay' && !widgetKey.banks && widgetKey.razorpayKeyId !== null
  const down = chosen && showDown ? chosen.plan.downPaymentPaise : null

  const list = rows.map((row, i) => (
    <EmiRow
      key={row.key}
      row={row}
      pricePaise={offer.amountPaise}
      open={i === 0}
      group={group}
      pick={pick}
      onPick={setPick}
      showDownPayment={showDown}
    />
  ))

  return (
    <>
      {tabs.length > 1 ? (
        <div className="emi-tabs" role="tablist">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={t.id === tab.id}
              aria-controls={panelId}
              className="emi-tabs__tab"
              onClick={() => handleTab(t.id)}
            >
              <span className="emi-tabs__long">{copy.tabs[t.id]}</span>
              <span className="emi-tabs__short">{copy.tabsShort[t.id]}</span>
            </button>
          ))}
        </div>
      ) : null}
      {/* Keyed by tab: a switch starts the list at the top with a quick fade. */}
      <div
        key={tab.id}
        id={panelId}
        className="emi-sheet__body"
        role={tabs.length > 1 ? 'tabpanel' : undefined}
      >
        {freeMonths.length > 0 ? (
          <p className="emi-sheet__lead">
            <span className="emi-badge emi-badge--good">{copy.cards.noCost}</span>
            {copy.noCostOn(listMonths(freeMonths))}
          </p>
        ) : tab.id === 'cardless' ? (
          <p className="emi-sheet__lead">{copy.cardlessIntro}</p>
        ) : null}
        {useWidget && widgetKey?.razorpayKeyId ? (
          <EmiRazorpayWidget keyId={widgetKey.razorpayKeyId} amountPaise={offer.amountPaise} active>
            {list}
          </EmiRazorpayWidget>
        ) : (
          list
        )}
        {hidden > 0 ? (
          <button type="button" className="emi-sheet__more" onClick={() => setShowAll(true)}>
            {copy.moreBanks(hidden)}
          </button>
        ) : null}
        {note ? <p className="emi-sheet__note">{note}</p> : null}
        {tab.id === 'cardless' && display?.laterAtPayment ? (
          <p className="emi-sheet__note">{copy.laterAtPayment}</p>
        ) : null}
      </div>
      <div className="emi-sheet__foot">
        {chosen && onChoose ? (
          <div className="emi-pick">
            <div className="emi-pick__text">
              <span className="emi-pick__name">
                {copy.picked(rowName(chosen.row), chosen.plan.months)}
              </span>
              <span className="emi-pick__amount">
                {down
                  ? copy.pickedWithNow(formatRupees(down), formatRupees(chosen.plan.monthlyPaise))
                  : copy.pickedMonthly(formatRupees(chosen.plan.monthlyPaise))}
                {chosen.plan.noCost === true ? (
                  <span className="emi-badge emi-badge--good">{copy.cards.noCost}</span>
                ) : null}
              </span>
            </div>
            <button
              type="button"
              className="emi-pick__buy"
              aria-label={copy.chooseLabel(chosen.plan.months, rowName(chosen.row))}
              disabled={busy}
              onClick={handleChoose}
            >
              {busy ? copy.choosing : copy.choose}
            </button>
          </div>
        ) : null}
        {failed ? (
          <p className="emi-sheet__error" role="alert">
            {copy.chooseFailed}
          </p>
        ) : null}
        <p className="emi-sheet__fine">{onChoose ? copy.footer : copy.footerCheckout}</p>
      </div>
    </>
  )
}
