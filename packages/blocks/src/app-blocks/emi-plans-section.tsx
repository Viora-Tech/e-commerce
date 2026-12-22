'use client'

import { useState } from 'react'
import { emiOffersContent as copy } from '../data/emi-offers'
import EmiRazorpayWidget from './emi-razorpay-widget'
import EmiRow from './emi-row'
import { type EmiPick, type EmiTab, ROWS_SHOWN } from './emi-sheet-view'

type EmiPlansSectionProps = {
  section: EmiTab
  /** The section's element id, so a card line can open the sheet scrolled to it. */
  id: string
  /** The product price the plans are for. */
  pricePaise: number
  /** Open the section's first row on first draw. */
  openFirst: boolean
  /** The radios' name, shared by every section: one picked plan in the sheet. */
  radioName: string
  pick: EmiPick | null
  onPick: (pick: EmiPick) => void
  showDownPayment: boolean
}

/**
 * One section of the EMI plans tab (Figma "EMI look v2", 9 Dec 2026): its heading (EMI on UPI
 * with a "No credit card needed" badge and how it works, Credit card EMI, Debit card EMI with
 * who can use it), its banks or lenders (four, then "Show N more banks"). Razorpay without its
 * bank list falls back to Razorpay's own widget.
 */
export default function EmiPlansSection({
  section,
  id,
  pricePaise,
  openFirst,
  radioName,
  pick,
  onPick,
  showDownPayment,
}: EmiPlansSectionProps) {
  // Hooks
  const [showAll, setShowAll] = useState(false)

  // Render logic
  const rows = showAll ? section.rows : section.rows.slice(0, ROWS_SHOWN)
  const hidden = section.rows.length - rows.length
  const only = section.rows.length === 1 ? section.rows[0]?.provider : null
  const widgetKey = only?.id === 'razorpay' && !only.banks ? only.razorpayKeyId : null
  const intro =
    section.id === 'cardless'
      ? copy.upiIntro
      : section.id === 'parts'
        ? copy.partsIntro
        : section.id === 'debit'
          ? copy.debitIntro
          : null
  const list = rows.map((row, i) => (
    <EmiRow
      key={row.key}
      row={row}
      pricePaise={pricePaise}
      open={openFirst && i === 0}
      group={`${id}-rows`}
      radioName={radioName}
      pick={pick}
      onPick={onPick}
      showDownPayment={showDownPayment}
    />
  ))

  return (
    <section id={id} className="emi-section" aria-label={copy.sections[section.id]}>
      <div className="emi-section__head">
        <h3 className="emi-section__title">
          {copy.sections[section.id]}
          {section.id === 'cardless' ? (
            <span className="emi-badge emi-badge--later">{copy.upiBadge}</span>
          ) : null}
        </h3>
        {intro ? <p className="emi-section__intro">{intro}</p> : null}
      </div>
      {widgetKey ? (
        <EmiRazorpayWidget keyId={widgetKey} amountPaise={pricePaise} active>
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
    </section>
  )
}
