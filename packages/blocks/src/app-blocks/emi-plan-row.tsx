import { emiOffersContent as copy } from '../data/emi-offers'
import type { EmiPlan } from './emi-offers-types'
import { formatRupees, planTotalPaise } from './emi-offers-view'

type EmiPlanRowProps = {
  plan: EmiPlan
  /** The product price the plan is for. */
  pricePaise: number
  /** The figures are worked out from the price: no total, part today or cost claim. */
  estimate: boolean
}

/**
 * One plan in the sheet: "₹675/month × 3", then what is paid today and the total, with a
 * "No extra cost" or "+₹106" chip when the provider's own terms say so.
 */
export default function EmiPlanRow({ plan, pricePaise, estimate }: EmiPlanRowProps) {
  // Render logic
  const today = !estimate && plan.downPaymentPaise ? formatRupees(plan.downPaymentPaise) : null
  const facts = estimate
    ? []
    : [
        today ? copy.today(today) : null,
        copy.total(formatRupees(planTotalPaise(plan, pricePaise))),
      ].filter((f): f is string => f !== null)
  const chip =
    estimate || plan.noCost === null ? null : plan.noCost ? (
      <span className="emi-chip emi-chip--good">{copy.noExtraCost}</span>
    ) : plan.extraPaise ? (
      <span className="emi-chip">{copy.extra(formatRupees(plan.extraPaise))}</span>
    ) : null

  return (
    <li className="emi-plan">
      <div className="emi-plan__main">
        <p className="emi-plan__amount">
          {formatRupees(plan.monthlyPaise)}
          <span className="emi-plan__months">{copy.months(plan.months)}</span>
        </p>
        {facts.length > 0 ? <p className="emi-plan__facts">{facts.join(' · ')}</p> : null}
      </div>
      {chip}
    </li>
  )
}
