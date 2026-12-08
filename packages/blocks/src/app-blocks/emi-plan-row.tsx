import { emiOffersContent as copy } from '../data/emi-offers'
import type { EmiPlan } from './emi-offers-types'
import { formatRupees, planInterestPaise, planTotalPaise } from './emi-offers-view'

type EmiPlanRowProps = {
  plan: EmiPlan
  /** The product price the plan is for. */
  pricePaise: number
  /** The figures are worked out from the price: no total, part today or cost claim. */
  estimate: boolean
  /** Who gives the plan, for the button's spoken label. */
  providerName: string
  /** Puts the item in the cart and opens checkout on this way to pay; no button without it. */
  onChoose?: (() => void) | undefined
  /** A Buy button was pressed: every button waits. */
  busy?: boolean | undefined
}

/**
 * One plan, laid out as Razorpay's Affordability Widget lists a tenure: "₹675/month × 3", then
 * the part today, the interest with the bank's rate (card EMI) and the total, a "No extra cost"
 * or "+₹106" chip, and "Buy with this plan".
 */
export default function EmiPlanRow({
  plan,
  pricePaise,
  estimate,
  providerName,
  onChoose,
  busy = false,
}: EmiPlanRowProps) {
  // Render logic
  const today = !estimate && plan.downPaymentPaise ? formatRupees(plan.downPaymentPaise) : null
  const interest = estimate ? null : planInterestPaise(plan)
  const facts = estimate
    ? []
    : [
        today ? copy.today(today) : null,
        interest !== null && interest > 0 && plan.ratePct != null
          ? copy.interest(formatRupees(interest), plan.ratePct)
          : null,
        copy.total(formatRupees(planTotalPaise(plan, pricePaise))),
      ].filter((f): f is string => f !== null)
  const chip =
    estimate || plan.noCost === null ? null : plan.noCost ? (
      <span className="emi-chip emi-chip--good">{copy.noExtraCost}</span>
    ) : plan.extraPaise && plan.ratePct == null ? (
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
      <div className="emi-plan__side">
        {chip}
        {onChoose ? (
          <button
            type="button"
            className="emi-plan__choose"
            aria-label={copy.chooseLabel(plan.months, providerName)}
            disabled={busy}
            onClick={onChoose}
          >
            {copy.choose}
          </button>
        ) : null}
      </div>
    </li>
  )
}
