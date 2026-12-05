'use client'

import { useRef, useState } from 'react'
import Icon from '../components/icon'
import { emiOffersContent as copy } from '../data/emi-offers'
import type { EmiOffersContext } from './emi-offers-types'
import { emiMarks, formatRupees, showsNoExtraCost } from './emi-offers-view'
import EmiPlansList from './emi-plans-list'

type EmiOffersBlockProps = {
  context: EmiOffersContext | null | undefined
}

/**
 * The EMI & pay later app under a product price: one card naming the cheapest monthly amount
 * across the providers the store turned on ("₹675/month", with "No extra cost" when the
 * provider's own terms say so), the ready providers' marks and "View plans". The whole card
 * opens the plans sheet (a dialog on desktop, a bottom sheet on phones). The offer is worked
 * out by the app (`emiOfferFor` in `@commerce/plugin-emi/offer-for`) for the selected variant,
 * or handed to the app block through `puck.metadata.appBlockContext.emiOffers`. The card is
 * static markup, so it renders on the server with no layout shift; Razorpay's own widget loads
 * only inside the open sheet (`emi-razorpay-widget.tsx`).
 */
export default function EmiOffersBlock({ context }: EmiOffersBlockProps) {
  // Hooks
  const [open, setOpen] = useState(false)
  const dialogRef = useRef<HTMLDialogElement>(null)

  // Event handlers
  const handleOpen = () => {
    dialogRef.current?.showModal()
    setOpen(true)
  }
  const handleClose = () => dialogRef.current?.close()
  const handleClosed = () => setOpen(false)

  // Early returns
  if (!context || context.providers.length === 0) return null

  // Render logic
  const estimate = context.providers.find((p) => p.id === context.cheapest)?.estimate ?? true
  const monthly = formatRupees(context.monthlyPaise)
  const amount = estimate ? copy.fromPerMonth(monthly) : copy.perMonth(monthly)
  const noExtraCost = showsNoExtraCost(context)

  return (
    <div className="emi-offers">
      <button
        type="button"
        className="emi-card"
        aria-haspopup="dialog"
        aria-label={copy.cardLabel(noExtraCost ? `${amount}, ${copy.noExtraCost}` : amount)}
        onClick={handleOpen}
      >
        <span className="emi-card__badge" aria-hidden="true">
          {copy.badge}
        </span>
        <span className="emi-card__text">
          <span className="emi-card__amount">
            <strong>{amount}</strong>
            {noExtraCost ? (
              <span className="emi-chip emi-chip--good">{copy.noExtraCost}</span>
            ) : null}
          </span>
          <span className="emi-card__marks" aria-hidden="true">
            {emiMarks(context).map((m) => (
              <span key={m} className={`emi-mark emi-mark--${m}`}>
                {copy.marks[m]}
              </span>
            ))}
          </span>
        </span>
        <span className="emi-card__go" aria-hidden="true">
          {copy.viewPlans}
          <Icon name="chevron-down" size={16} />
        </span>
      </button>
      <dialog
        ref={dialogRef}
        className="offer-modal emi-offers__dialog"
        aria-label={copy.kicker}
        onClose={handleClosed}
      >
        <div className="offer-modal__panel">
          <div className="offer-modal__head emi-sheet__head">
            <div className="emi-sheet__titles">
              <p className="emi-sheet__kicker">{copy.kicker}</p>
              <h2 className="offer-modal__heading">
                {copy.heading(formatRupees(context.amountPaise))}
              </h2>
            </div>
            <button
              type="button"
              className="offer-modal__close"
              aria-label={copy.close}
              onClick={handleClose}
            >
              <Icon name="close" size={20} />
            </button>
          </div>
          <div className="offer-modal__body emi-sheet__body">
            {open ? <EmiPlansList offer={context} active={open} /> : null}
          </div>
          <p className="emi-sheet__foot">{copy.checkout}</p>
        </div>
      </dialog>
    </div>
  )
}
