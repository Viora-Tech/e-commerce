'use client'

import { useRef, useState } from 'react'
import Icon from '../components/icon'
import { emiOffersContent as copy } from '../data/emi-offers'
import { useFormatPaise } from '../money-format'
import type { EmiOffersContext } from './emi-offers-types'
import EmiPlansList from './emi-plans-list'

type EmiOffersBlockProps = {
  context: EmiOffersContext | null | undefined
}

/**
 * The EMI & pay later app under a product price: one line naming the cheapest monthly option
 * across the providers the store turned on ("or ₹1,250/month with Snapmint EMI · View plans"),
 * and a dialog listing every provider's plans. The offer is worked out by the app
 * (`emiOfferFor` in `@commerce/plugin-emi/offer-for`) for the selected variant, or handed to the
 * app block through `puck.metadata.appBlockContext.emiOffers`. The line is static text, so it
 * renders on the server with no layout shift; Razorpay's own widget loads only inside the open
 * list (`emi-razorpay-widget.tsx`).
 */
export default function EmiOffersBlock({ context }: EmiOffersBlockProps) {
  // Hooks
  const formatPaise = useFormatPaise()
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
  const cheapest = context.providers.find((p) => p.id === context.cheapest)
  const monthly = formatPaise(context.monthlyPaise)
  const name = copy.providers[context.cheapest]
  const line = cheapest?.estimate ? copy.lineFrom(monthly, name) : copy.line(monthly, name)

  return (
    <div className="emi-offers">
      <p className="emi-offers__line text-small">
        <span>{line}</span>
        <button
          type="button"
          className="emi-offers__more"
          aria-haspopup="dialog"
          onClick={handleOpen}
        >
          {copy.viewPlans}
        </button>
      </p>
      <dialog
        ref={dialogRef}
        className="offer-modal emi-offers__dialog"
        aria-label={copy.heading}
        onClose={handleClosed}
      >
        <div className="offer-modal__panel">
          <div className="offer-modal__head">
            <h2 className="offer-modal__heading">{copy.heading}</h2>
            <button
              type="button"
              className="offer-modal__close"
              aria-label={copy.close}
              onClick={handleClose}
            >
              <Icon name="close" size={20} />
            </button>
          </div>
          <div className="offer-modal__body">
            {open ? <EmiPlansList offer={context} active={open} /> : null}
          </div>
        </div>
      </dialog>
    </div>
  )
}
