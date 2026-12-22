'use client'

import { EmiOffersBlock, trackCommerce, useFormatPaise, useMarketPricing } from '@commerce/blocks'
import type { CartView } from '@commerce/core'
import { CHECKOUT_LIMITS } from '@commerce/core/checkout-rules'
import { addPaymentInfoEventId } from '@commerce/core/pixels'
import { type EmiOffersConfig, emiOfferFor } from '@commerce/plugin-emi/offer-for'
import PaymentMethods from '@/components/checkout/payment-methods'
import { checkoutContent as content } from '@/data/checkout'
import { storeCreditCheckoutContent } from '@/data/store-credit'
import { CK_INPUT, CK_LABEL } from '@/lib/checkout-classes'
import { recommendedMethodId } from '@/lib/checkout-preview'
import type { CheckoutFormModel } from '@/lib/use-checkout-form'

type CheckoutPaymentStepProps = {
  ck: CheckoutFormModel
  /**
   * EMI & pay later, where its Checkout switch shows it: "or ₹X/month with EMI · View plans"
   * under the ways to pay, opening the plans sheet without a Buy button. Display only: the
   * shopper still picks card EMI or Snapmint among the ways to pay. Null hides it.
   */
  emi?: EmiOffersConfig | null | undefined
}

/** Ways to pay the EMI line is about: a gateway with card EMI, or a lender (Snapmint, Velocity). */
const EMI_METHODS = new Set(['razorpay', 'cashfree', 'snapmint', 'velocity'])

/** AddPaymentInfo ids already reported in this tab: one per cart and way to pay. */
const reported = new Set<string>()

/**
 * Pixels app: the shopper picked a way to pay. Sent like InitiateCheckout (cart value, variant
 * ids), and only after a yes to marketing (the listener's rule); picking a method again is not
 * a new event, picking another one is.
 */
function trackPaymentInfo(cart: CartView, methodId: string): void {
  const eventId = addPaymentInfoEventId(cart.id, methodId)
  if (reported.has(eventId)) return
  reported.add(eventId)
  trackCommerce({
    name: 'AddPaymentInfo',
    eventId,
    valuePaise: cart.subtotalPaise,
    contentIds: cart.lines.map((l) => l.variantId),
    numItems: cart.lines.reduce((n, l) => n + l.quantity, 0),
  })
}

/**
 * The Payment card's body (design): the ways to pay as radio cards (UPI first, cash on
 * delivery last), the picked one opening onto what happens next, and the order note when the
 * store takes one. Paying
 * opens the provider's own window or the UPI QR, as before.
 */
export default function CheckoutPaymentStep({ ck, emi = null }: CheckoutPaymentStepProps) {
  // Hooks
  // A market in another currency with a way to pay that charges rupees: said here beside the
  // ways to pay too, since a phone keeps the summary (and its note) folded away.
  const money = useFormatPaise()
  const pricing = useMarketPricing()

  // Event handlers
  const handleSelect = (id: string) => {
    ck.handlePayment(id)
    trackPaymentInfo(ck.cart, id)
  }

  // Render logic
  const { totals } = ck
  // Markets: a way to pay that charges the market's currency ($44.55) needs no rupee note.
  const chargedInMarket = totals.offered.some((m) => m.id === totals.payment && m.abroad)
  const emiOffer =
    !pricing &&
    !totals.coveredByCards &&
    totals.offered.some((m) => EMI_METHODS.has(m.id) && !m.blocked)
      ? emiOfferFor(emi, totals.payNowPaise)
      : null

  return (
    <div className="flex flex-col gap-4">
      {pricing && !totals.coveredByCards && !chargedInMarket ? (
        <p className="rounded-ck border border-ck-line bg-ck-canvas px-4 py-3 text-[0.8125rem] text-ck-ink">
          {content.chargedInRupees(ck.payNow, money(totals.payNowPaise))}
        </p>
      ) : null}
      {totals.coveredByCards ? (
        <p className="rounded-ck border border-ck-line bg-ck-canvas px-4 py-3 text-[0.875rem] text-ck-ink">
          {totals.storeCreditUsedPaise === 0
            ? content.paidByGiftCard
            : totals.cardRows.length > 0
              ? storeCreditCheckoutContent.paidByBoth
              : storeCreditCheckoutContent.paidBy}
        </p>
      ) : totals.offered.length === 0 ? (
        // Every way to pay is hidden for this order (Settings → Payments → customizations).
        <p
          role="alert"
          className="rounded-ck border border-ck-line bg-ck-canvas px-4 py-3 text-[0.875rem] text-ck-ink"
        >
          {content.noWayToPay}
        </p>
      ) : (
        <PaymentMethods
          methods={totals.offered}
          selected={totals.payment}
          codBlocked={totals.codBlocked}
          codNote={totals.codNote}
          amountLabel={ck.payNow}
          recommendedId={recommendedMethodId(
            totals.offered,
            ck.settings.recommendedMethod,
            totals.codBlocked,
          )}
          onSelect={handleSelect}
        />
      )}
      {emiOffer ? <EmiOffersBlock context={emiOffer} layout="line" /> : null}
      {ck.settings.orderNotes ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="checkout-note" className={CK_LABEL}>
            {ck.copy.fields.note}
          </label>
          <textarea
            id="checkout-note"
            className={`${CK_INPUT} min-h-[5.5rem] resize-y py-3`}
            rows={3}
            maxLength={CHECKOUT_LIMITS.note}
            placeholder={ck.copy.fields.notePlaceholder}
            value={ck.form.note}
            onChange={ck.set('note')}
          />
        </div>
      ) : null}
    </div>
  )
}
