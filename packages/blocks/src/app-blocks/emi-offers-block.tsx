'use client'

import { useRef, useState } from 'react'
import Icon from '../components/icon'
import { emiOffersContent as copy } from '../data/emi-offers'
import type { EmiBuy, EmiOffersContext, EmiPayChoice } from './emi-offers-types'
import { emiCheckoutHref, emiMarks, formatRupees, showsNoExtraCost } from './emi-offers-view'
import EmiPlansList from './emi-plans-list'

type EmiOffersBlockProps = {
  context: EmiOffersContext | null | undefined
  /**
   * Buys the selected variant (the product page's buy box passes it while the variant can be
   * bought). With it, every plan gets "Buy with this plan", which checks out that item alone with
   * that way to pay picked (`?pay=`); without it the sheet only shows the plans.
   */
  onBuy?: EmiBuy | undefined
}

/**
 * The EMI & pay later app under a product price, after Razorpay's Affordability Widget: one
 * small line, "EMI from ₹675/month" (with "No cost EMI available" when the provider's own terms
 * say so), the ready providers' marks and "View plans". The line opens the plans sheet (a dialog
 * on desktop, a bottom sheet on phones) with a "Card EMI" tab (Razorpay's banks and tenures) and
 * a "Cardless EMI / Pay later" tab (Snapmint by UPI). The offer is worked out by the app
 * (`emiOfferFor` in `@commerce/plugin-emi/offer-for`) for the selected variant, or handed to the
 * app block through `puck.metadata.appBlockContext.emiOffers`. Static markup, so it renders on
 * the server with no layout shift.
 */
export default function EmiOffersBlock({ context, onBuy }: EmiOffersBlockProps) {
  // Hooks
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const dialogRef = useRef<HTMLDialogElement>(null)

  // Event handlers
  const handleOpen = () => {
    dialogRef.current?.showModal()
    setOpen(true)
  }
  const handleClose = () => dialogRef.current?.close()
  const handleClosed = () => setOpen(false)
  const handleChoose = async (choice: EmiPayChoice) => {
    if (!onBuy || busy) return
    setBusy(true)
    setFailed(false)
    let href = emiCheckoutHref(choice)
    try {
      const done = await onBuy(choice)
      if (done && 'error' in done) throw new Error(done.error)
      if (done) href = done.href
    } catch {
      setBusy(false)
      setFailed(true)
      return
    }
    // Stays busy while the page changes, so a second tap does not buy the item again.
    window.location.assign(href)
  }

  // Early returns
  if (!context || context.providers.length === 0) return null

  // Render logic
  const amount = copy.lineFrom(formatRupees(context.monthlyPaise))
  const noExtraCost = showsNoExtraCost(context)

  return (
    <div className="emi-offers">
      <button
        type="button"
        className="emi-line"
        aria-haspopup="dialog"
        aria-label={copy.cardLabel(noExtraCost ? `${amount}, ${copy.noCostEmi}` : amount)}
        onClick={handleOpen}
      >
        <span className="emi-line__text">
          <strong>{amount}</strong>
          {noExtraCost ? <span className="emi-line__good">{copy.noCostEmi}</span> : null}
        </span>
        <span className="emi-line__marks" aria-hidden="true">
          {emiMarks(context).map((m) => (
            <span key={m} className={`emi-mark emi-mark--${m}`}>
              {copy.marks[m]}
            </span>
          ))}
        </span>
        <span className="emi-line__go" aria-hidden="true">
          {copy.viewPlans}
          <Icon name="chevron-down" size={14} />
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
            {open ? (
              <EmiPlansList
                offer={context}
                active={open}
                onChoose={onBuy ? handleChoose : undefined}
                busy={busy}
              />
            ) : null}
          </div>
          {failed ? (
            <p className="emi-sheet__error" role="alert">
              {copy.chooseFailed}
            </p>
          ) : busy ? (
            <p className="emi-sheet__foot" aria-live="polite">
              {copy.choosing}
            </p>
          ) : (
            <p className="emi-sheet__foot">{onBuy ? copy.checkoutPick : copy.checkout}</p>
          )}
        </div>
      </dialog>
    </div>
  )
}
