import Icon from '../components/icon'
import { emiOffersContent as copy } from '../data/emi-offers'
import EmiLogo from './emi-logo'
import { formatRupees, planTotalPaise } from './emi-offers-view'
import {
  type EmiPick,
  type EmiRow as Row,
  rowHasNoCost,
  rowLogo,
  rowName,
  shownInterestPaise,
} from './emi-sheet-view'

type EmiRowProps = {
  row: Row
  /** The product price the plans are for. */
  pricePaise: number
  /** Open on first draw (the first row of a tab). */
  open: boolean
  /** The `<details name>` group: one row open at a time. */
  group: string
  pick: EmiPick | null
  onPick: (pick: EmiPick) => void
  /** Snapmint's part paid now under its name. */
  showDownPayment: boolean
}

/**
 * One bank (or lender) in the sheet (Figma 2a, 2b): its logo, name, a "No Cost EMI" badge when a
 * tenure costs nothing, "from ₹X/mo" while closed, and opened, its tenures as a table (Tenure |
 * Monthly | Interest | Total; phones fold Interest under Monthly and drop Total), each tenure a
 * radio that picks the plan for "Buy with this plan".
 */
export default function EmiRow({
  row,
  pricePaise,
  open,
  group,
  pick,
  onPick,
  showDownPayment,
}: EmiRowProps) {
  // Render logic
  const name = rowName(row)
  const logo = rowLogo(row)
  const estimate = row.provider.estimate
  const down = row.plans.find((p) => p.downPaymentPaise)?.downPaymentPaise ?? null
  const subline = showDownPayment && !estimate && down ? copy.payNow(formatRupees(down)) : null

  return (
    <details className="emi-row" name={group} open={open}>
      <summary className="emi-row__head">
        <EmiLogo src={logo?.src ?? null} wide={logo?.wide} name={name} />
        <span className="emi-row__titles">
          <span className="emi-row__name">
            {name}
            {rowHasNoCost(row) ? (
              <span className="emi-badge emi-badge--good">{copy.cards.noCost}</span>
            ) : null}
          </span>
          {subline ? <span className="emi-row__sub">{subline}</span> : null}
        </span>
        <span className="emi-row__from">{copy.rowFrom(formatRupees(row.monthlyPaise))}</span>
        <Icon name="chevron-down" size={16} />
      </summary>
      <div className="emi-table" role="radiogroup" aria-label={name}>
        <div className="emi-table__head" aria-hidden="true">
          <span>{copy.table.tenure}</span>
          <span>{copy.table.monthly}</span>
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
                  name={`${group}-plan`}
                  checked={picked}
                  onChange={() => onPick({ key: row.key, months: plan.months })}
                />
                {copy.months(plan.months)}
                {plan.noCost === true ? (
                  <span className="emi-badge emi-badge--good">{copy.cards.noCost}</span>
                ) : null}
              </span>
              <span className="emi-table__monthly">
                {formatRupees(plan.monthlyPaise)}
                <span className="emi-table__per">{copy.perMonthShort}</span>
              </span>
              <span
                className={`emi-table__interest${interest === 0 ? ' is-free' : ''}`}
                data-label={copy.table.interest}
              >
                {interest === null ? copy.notKnown : formatRupees(interest)}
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
      </div>
    </details>
  )
}
