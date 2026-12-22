import Icon from '../components/icon'
import { emiOffersContent as copy } from '../data/emi-offers'
import EmiLogo from './emi-logo'
import { formatRupees, planTotalPaise } from './emi-offers-view'
import {
  type EmiPick,
  type EmiRow as Row,
  rowGateway,
  rowLogo,
  rowName,
  rowSubline,
  shownInterestPaise,
} from './emi-sheet-view'

type EmiRowProps = {
  row: Row
  /** The product price the plans are for. */
  pricePaise: number
  /** Open on first draw (the first row of a section). */
  open: boolean
  /** The `<details name>` group: one row open at a time in a section. */
  group: string
  /** The radios' name: one picked plan across the whole sheet. */
  radioName: string
  pick: EmiPick | null
  onPick: (pick: EmiPick) => void
  /** Snapmint's part paid now under its name. */
  showDownPayment: boolean
}

/**
 * One bank (or lender) in the EMI plans tab (Figma "EMI look v2", 9 Dec 2026): its logo, name,
 * "from ₹X/month · No cost" (or the bank's yearly rate), and a chip naming the gateway the plans
 * come from ("via Razorpay"), so the same bank from two gateways reads as two groups. Opened, its
 * tenures as a table (Months | Monthly | Interest | Total; phones fold Interest under Monthly and
 * drop Total), each tenure a radio that picks the plan for "Buy with this plan".
 */
export default function EmiRow({
  row,
  pricePaise,
  open,
  group,
  radioName,
  pick,
  onPick,
  showDownPayment,
}: EmiRowProps) {
  // Render logic
  const name = rowName(row)
  const logo = rowLogo(row)
  const gateway = rowGateway(row)
  const estimate = row.provider.estimate
  // Velocity's plan is equal parts, not months (22 Dec 2026).
  const parts = row.provider.id === 'velocity'
  const down = row.plans.find((p) => p.downPaymentPaise)?.downPaymentPaise ?? null
  const payNow = showDownPayment && !estimate && down ? copy.payNow(formatRupees(down)) : null

  return (
    <details className="emi-row" name={group} open={open}>
      <summary className="emi-row__head">
        <EmiLogo src={logo?.src ?? null} wide={logo?.wide} name={name} />
        <span className="emi-row__titles">
          <span className="emi-row__name">{name}</span>
          <span className="emi-row__sub">{rowSubline(row)}</span>
          {payNow ? <span className="emi-row__sub">{payNow}</span> : null}
        </span>
        <span className="emi-gateway">
          <img src={gateway.logo} alt="" className="emi-gateway__mark" />
          {copy.via(gateway.name)}
        </span>
        <Icon name="chevron-down" size={16} />
      </summary>
      <div
        className="emi-table"
        role="radiogroup"
        aria-label={`${name}, ${copy.via(gateway.name)}`}
      >
        <div className="emi-table__head" aria-hidden="true">
          <span>{parts ? copy.partsTable.tenure : copy.table.tenure}</span>
          <span>{parts ? copy.partsTable.monthly : copy.table.monthly}</span>
          <span>{copy.table.interest}</span>
          <span>{copy.table.total}</span>
        </div>
        {row.plans.map((plan) => {
          const picked = pick?.key === row.key && pick.months === plan.months
          const interest = shownInterestPaise(plan, estimate)
          const total = estimate && plan.noCost !== true ? null : planTotalPaise(plan, pricePaise)
          return (
            <label key={plan.months} className={`emi-table__row${picked ? ' is-picked' : ''}`}>
              <span className="emi-table__tenure">
                <input
                  type="radio"
                  name={radioName}
                  checked={picked}
                  onChange={() => onPick({ key: row.key, months: plan.months })}
                />
                {parts ? copy.parts(plan.months) : copy.months(plan.months)}
              </span>
              <span className="emi-table__monthly">
                {formatRupees(plan.monthlyPaise)}
                <span className="emi-table__per">
                  {parts ? copy.perPartShort : copy.perMonthShort}
                </span>
              </span>
              <span className="emi-table__interest" data-label={copy.table.interest}>
                {interest === 0 ? (
                  <span className="emi-badge emi-badge--good">{copy.noCostTag}</span>
                ) : interest === null ? (
                  copy.notKnown
                ) : (
                  copy.interestPlus(formatRupees(interest))
                )}
              </span>
              <span className="emi-table__total">
                {total === null ? copy.notKnown : formatRupees(total)}
              </span>
            </label>
          )
        })}
        {estimate ? <p className="emi-table__note">{copy.estimate}</p> : null}
        {row.provider.id === 'snapmint' && !estimate ? (
          <p className="emi-table__note">{copy.noteSnapmint}</p>
        ) : null}
        {parts ? <p className="emi-table__note">{copy.noteVelocity}</p> : null}
      </div>
    </details>
  )
}
