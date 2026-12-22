'use client'

import { type MouseEvent, type SyntheticEvent, useRef, useState } from 'react'
import Icon from '../components/icon'
import { emiOffersContent as copy } from '../data/emi-offers'
import EmiOfferCards from './emi-offer-cards'
import type { EmiBuy, EmiDealItem, EmiOffersContext, EmiPayChoice } from './emi-offers-types'
import { type EmiBuyBlock, emiCheckoutHref, formatRupees } from './emi-offers-view'
import EmiSheet from './emi-sheet'
import { type EmiSheetTabId, type EmiTabId, emiCards, tabFor } from './emi-sheet-view'

type EmiOffersBlockProps = {
  context: EmiOffersContext | null | undefined
  /**
   * Buys the selected variant (the product page's buy box passes it while the variant can be
   * bought). With it, the sheet's foot has "Buy with EMI", which checks out that item alone
   * with that way to pay picked (`?pay=`); without it the sheet only shows the plans.
   */
  onBuy?: EmiBuy | undefined
  /** Why the selected variant cannot be bought: "Buy with EMI" shows, turned off, with it. */
  buyBlocked?: EmiBuyBlock | null | undefined
  /**
   * `cards`: the product page's banner, card EMI line and offers line. `line`: one line, "or ₹X/month
   * with EMI · View plans", for the cart and checkout's payment step.
   */
  layout?: 'cards' | 'line' | undefined
  /** The product's name in the sheet's header; the price alone without it. */
  title?: string | null | undefined
  /**
   * The offers line and Offers tab's rows for this price (`dealItems`), product page only; none
   * (the default) shows the EMI banner alone.
   */
  deals?: EmiDealItem[] | undefined
}

const NO_DEALS: EmiDealItem[] = []

/** The sheet's slide-out, in ms; a little over the CSS's 0.2s so `animationend` normally wins. */
const CLOSE_MS = 260

/**
 * Closes the sheet after its slide-out (`data-closing` runs it in `component-emi.css`), so it
 * does not vanish mid-frame. A timer backs up `animationend` (reduced motion, a hidden tab).
 */
function closeAnimated(dialog: HTMLDialogElement | null): void {
  if (!dialog?.open || dialog.dataset.closing) return
  dialog.dataset.closing = ''
  let done = false
  const finish = () => {
    if (done) return
    done = true
    dialog.removeEventListener('animationend', onEnd)
    delete dialog.dataset.closing
    dialog.close()
  }
  const onEnd = (e: AnimationEvent) => {
    if (e.target === dialog) finish()
  }
  dialog.addEventListener('animationend', onEnd)
  window.setTimeout(finish, CLOSE_MS)
}

/**
 * The EMI & offers app on the storefront (Figma "EMI look v2", 9 Dec 2026): the product page's
 * banner under the price (and the offers line when the merchant shows offers), or the cart's and
 * checkout's one line, opening the "EMI & offers" sheet (a panel from the right on desktop, a
 * bottom sheet on phones). The offer is worked out by the app
 * (`emiOfferFor` in `@commerce/plugin-emi/offer-for`) for the selected variant or the cart total,
 * or handed to the app block through `puck.metadata.appBlockContext.emiOffers`. Static markup
 * until opened, so it renders on the server with no layout shift.
 */
export default function EmiOffersBlock({
  context,
  onBuy,
  buyBlocked = null,
  layout = 'cards',
  title = null,
  deals = NO_DEALS,
}: EmiOffersBlockProps) {
  // Hooks
  const [tab, setTab] = useState<EmiSheetTabId | null>(null)
  const [focus, setFocus] = useState<EmiTabId | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const dialogRef = useRef<HTMLDialogElement>(null)

  // Event handlers
  const handleOpen = (kind: 'card' | 'cardless' | 'cheapest' | 'offers') => {
    if (!context) return
    setFailed(false)
    setTab(kind === 'offers' ? 'offers' : 'plans')
    setFocus(kind === 'offers' ? null : tabFor(context, kind))
    dialogRef.current?.showModal()
  }
  const handleClose = () => closeAnimated(dialogRef.current)
  // Escape: slide out like the close button rather than vanishing.
  const handleCancel = (e: SyntheticEvent<HTMLDialogElement>) => {
    e.preventDefault()
    handleClose()
  }
  const handleClosed = () => {
    if (dialogRef.current) delete dialogRef.current.dataset.closing
    setTab(null)
  }
  // A tap on the dim backdrop (the dialog element itself, outside its panel) closes the sheet.
  const handleBackdrop = (e: MouseEvent<HTMLDialogElement>) => {
    if (e.target === e.currentTarget) handleClose()
  }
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
  const cards = emiCards(context)
  const lineMonthly = formatRupees(context.monthlyPaise)
  const lineText = cards.card?.noCost ? copy.lineNoCost(lineMonthly) : copy.line(lineMonthly)
  const sheetTitle = deals.length > 0 ? copy.titleWithOffers : copy.title

  return (
    <div className={`emi-offers emi-offers--${layout}`}>
      {layout === 'line' ? (
        <button
          type="button"
          className="emi-line"
          aria-haspopup="dialog"
          onClick={() => handleOpen('cheapest')}
        >
          <span>{lineText}</span>
          <span className="emi-line__go">
            {copy.lineAction}
            <Icon name="arrow-right" size={14} />
          </span>
        </button>
      ) : (
        <EmiOfferCards offer={context} onOpen={handleOpen} deals={deals} />
      )}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes a modal dialog natively. */}
      <dialog
        ref={dialogRef}
        className="emi-sheet"
        aria-label={sheetTitle}
        onClose={handleClosed}
        onCancel={handleCancel}
        onClick={handleBackdrop}
      >
        <div className="emi-sheet__panel">
          <div className="emi-sheet__head">
            <div className="emi-sheet__titles">
              <h2 className="emi-sheet__title">{sheetTitle}</h2>
              <p className="emi-sheet__subtitle">
                {copy.subtitle(title, formatRupees(context.amountPaise))}
              </p>
            </div>
            <button
              type="button"
              className="emi-sheet__close"
              aria-label={copy.close}
              onClick={handleClose}
            >
              <Icon name="close" size={18} />
            </button>
          </div>
          {tab ? (
            <EmiSheet
              key={`${tab}-${focus}`}
              offer={context}
              startTab={tab}
              focus={focus}
              deals={deals}
              onChoose={onBuy ? handleChoose : undefined}
              buyBlocked={buyBlocked}
              busy={busy}
              failed={failed}
            />
          ) : null}
        </div>
      </dialog>
    </div>
  )
}
