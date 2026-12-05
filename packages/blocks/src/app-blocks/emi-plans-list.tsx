'use client'

import { emiOffersContent as copy } from '../data/emi-offers'
import { useFormatPaise } from '../money-format'
import type { EmiOffersContext, EmiPlan, EmiProviderOffer } from './emi-offers-types'
import EmiRazorpayWidget from './emi-razorpay-widget'

type EmiPlansListProps = {
  offer: EmiOffersContext
  /** The list is on screen (its dialog is open): Razorpay's widget loads only then. */
  active: boolean
}

/** The tenure of the provider's lowest monthly plan. */
function longestMonths(p: EmiProviderOffer): number {
  return p.plans.find((plan) => plan.monthlyPaise === p.monthlyPaise)?.months ?? 0
}

/**
 * Every provider the store turned on, with its plans for the price: monthly amount × months,
 * Snapmint's down payment, and "No cost EMI" or the extra cost when the provider's terms say.
 * Figures worked out from common tenures say "from" and carry the estimate note.
 */
export default function EmiPlansList({ offer, active }: EmiPlansListProps) {
  // Hooks
  const formatPaise = useFormatPaise()

  // Helpers
  const planRow = (plan: EmiPlan) => (
    <li key={plan.months} className="emi-plans__plan">
      <span className="emi-plans__amount">
        {plan.downPaymentPaise ? (
          <span className="emi-plans__now">
            {copy.downPayment(formatPaise(plan.downPaymentPaise))} +{' '}
          </span>
        ) : null}
        {copy.plan(formatPaise(plan.monthlyPaise), plan.months)}
      </span>
      {plan.noCost === true ? (
        <span className="emi-plans__tag">{copy.noCost}</span>
      ) : plan.noCost === false && plan.extraPaise ? (
        <span className="emi-plans__note">{copy.extra(formatPaise(plan.extraPaise))}</span>
      ) : null}
    </li>
  )
  const plans = (p: EmiProviderOffer) => (
    <>
      <ul className="emi-plans__list">{p.plans.map(planRow)}</ul>
      {p.estimate ? <p className="emi-plans__note">{copy.estimate}</p> : null}
    </>
  )

  return (
    <div className="emi-plans">
      <p className="emi-plans__for">{copy.forPrice(formatPaise(offer.amountPaise))}</p>
      {offer.providers.map((p) => (
        <section key={p.id} className="emi-plans__provider" aria-label={copy.providers[p.id]}>
          <div className="emi-plans__head">
            <span className={`emi-plans__mark emi-plans__mark--${p.id}`}>
              {copy.providers[p.id]}
            </span>
            <span className="emi-plans__from">
              {p.estimate
                ? copy.from(formatPaise(p.monthlyPaise))
                : copy.plan(formatPaise(p.monthlyPaise), longestMonths(p))}
            </span>
          </div>
          {p.razorpayKeyId ? (
            <EmiRazorpayWidget
              keyId={p.razorpayKeyId}
              amountPaise={offer.amountPaise}
              active={active}
            >
              {plans(p)}
            </EmiRazorpayWidget>
          ) : (
            plans(p)
          )}
        </section>
      ))}
      <p className="emi-plans__note">{copy.checkout}</p>
    </div>
  )
}
