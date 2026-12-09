'use client'

import { useId, useState } from 'react'
import { emiOffersContent as copy } from '../data/emi-offers'
import EmiDealsList from './emi-deals-list'
import type { EmiDealItem, EmiOffersContext, EmiPayChoice } from './emi-offers-types'
import { emiPayChoice, formatRupees } from './emi-offers-view'
import EmiRazorpayWidget from './emi-razorpay-widget'
import EmiRow from './emi-row'
import {
  defaultPick,
  type EmiPick,
  type EmiSheetTabId,
  type EmiTab,
  emiTabs,
  noCostMonthsIn,
  pickedPlan,
  ROWS_SHOWN,
  rowName,
} from './emi-sheet-view'

type EmiSheetProps = {
  offer: EmiOffersContext
  /** The tab the sheet opens on. */
  startTab: EmiSheetTabId
  /** The Offers tab's rows; none hides the tab. */
  deals: EmiDealItem[]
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
 * Debit card EMI, Cardless & Pay later; only those with plans; then Offers when it has rows), the banks or lenders of the open
 * tab (four, then "Show N more banks"), a note on fees, and at the bottom the picked plan with
 * "Buy with this plan". Razorpay without its bank list falls back to Razorpay's own widget.
 */
export default function EmiSheet({
  offer,
  startTab,
  deals,
  onChoose,
  busy,
  failed,
}: EmiSheetProps) {
  // Hooks
  const [tabId, setTabId] = useState<EmiSheetTabId>(startTab)
  const [pick, setPick] = useState<EmiPick | null>(() => {
    const all = emiTabs(offer)
    return startTab === 'offers' ? null : defaultPick(all.find((t) => t.id === startTab) ?? all[0])
  })
  const [showAll, setShowAll] = useState(false)
  const baseId = useId()

  // Helpers
  const panelRole = () =>
    emiTabs(offer).length + (deals.length > 0 ? 1 : 0) > 1 ? 'tabpanel' : undefined
  const tabOf = (id: EmiSheetTabId): EmiTab | undefined => {
    const all = emiTabs(offer)
    return all.find((t) => t.id === id) ?? (id === 'offers' ? undefined : all[0])
  }

  // Event handlers
  const handleTab = (id: EmiSheetTabId) => {
    setTabId(id)
    setShowAll(false)
    setPick(id === 'offers' ? null : defaultPick(tabOf(id)))
  }
  const handleChoose = () => {
    const chosen = pickedPlan(tabOf(tabId), pick)
    if (chosen && onChoose) onChoose(emiPayChoice(chosen.row.provider.id))
  }

  // Early returns
  if (emiTabs(offer).length === 0 && deals.length === 0) return null
  if (tabId === 'offers' || emiTabs(offer).length === 0) {
    return (
      <>
        <SheetTabs
          offer={offer}
          deals={deals}
          current="offers"
          panelId={`${baseId}-panel`}
          onTab={handleTab}
        />
        <div key="offers" id={`${baseId}-panel`} className="emi-sheet__body" role={panelRole()}>
          <EmiDealsList items={deals} />
        </div>
        <div className="emi-sheet__foot">
          <p className="emi-sheet__fine">{copy.deals.fine}</p>
        </div>
      </>
    )
  }

  // Render logic
  const tab = tabOf(tabId) as EmiTab
  const rows = showAll ? tab.rows : tab.rows.slice(0, ROWS_SHOWN)
  const hidden = tab.rows.length - rows.length
  const freeMonths = tab.id === 'cardless' ? [] : noCostMonthsIn(tab)
  const chosen = pickedPlan(tab, pick)
  const display = offer.display
  const showDown = display?.showDownPayment ?? true
  const group = `${baseId}-rows`
  const note =
    tab.id === 'cardless' ? null : freeMonths.length > 0 ? copy.noteNoCost : copy.noteCard
  const widgetKey = tab.rows.length === 1 ? tab.rows[0]?.provider : null
  const useWidget =
    widgetKey?.id === 'razorpay' && !widgetKey.banks && widgetKey.razorpayKeyId !== null
  const down = chosen && showDown ? chosen.plan.downPaymentPaise : null
  // Whose plan the fine print names: the picked plan's provider, else the tab's first row's.
  const footFor = (chosen?.row ?? tab.rows[0])?.provider.id ?? 'razorpay'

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
      <SheetTabs
        offer={offer}
        deals={deals}
        current={tab.id}
        panelId={`${baseId}-panel`}
        onTab={handleTab}
      />
      {/* Keyed by tab: a switch starts the list at the top with a quick fade. */}
      <div key={tab.id} id={`${baseId}-panel`} className="emi-sheet__body" role={panelRole()}>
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
        <p className="emi-sheet__fine">{onChoose ? copy.footer[footFor] : copy.footerCheckout}</p>
      </div>
    </>
  )
}

type SheetTabsProps = {
  offer: EmiOffersContext
  deals: EmiDealItem[]
  current: EmiSheetTabId
  panelId: string
  onTab: (id: EmiSheetTabId) => void
}

/** The tab bar: the EMI tabs with plans, then Offers when it has rows; hidden with one tab. */
function SheetTabs({ offer, deals, current, panelId, onTab }: SheetTabsProps) {
  // Render logic
  const ids: EmiSheetTabId[] = [
    ...emiTabs(offer).map((t) => t.id),
    ...(deals.length > 0 ? (['offers'] as const) : []),
  ]
  if (ids.length < 2) return null
  return (
    <div className="emi-tabs" role="tablist">
      {ids.map((id) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={id === current}
          aria-controls={panelId}
          className="emi-tabs__tab"
          onClick={() => onTab(id)}
        >
          <span className="emi-tabs__long">{id === 'offers' ? copy.deals.tab : copy.tabs[id]}</span>
          <span className="emi-tabs__short">
            {id === 'offers' ? copy.deals.tab : copy.tabsShort[id]}
          </span>
        </button>
      ))}
    </div>
  )
}
