import { emiOffersContent as copy } from '../data/emi-offers'
import EmiDealRow from './emi-deal-row'
import { dealGroups } from './emi-deals-view'
import type { EmiDealItem } from './emi-offers-types'

type EmiDealsListProps = {
  /** The rows for the selected variant's price (`dealItems`). */
  items: EmiDealItem[]
}

/**
 * The sheet's Offers tab (EMI & offers, 9 Dec 2026): a short lead, then the offers in groups,
 * Payment offers (UPI, the merchant's bank and card offers), Discounts (picked codes with Copy
 * code, automatic ones) and Shipping, each group only when it has a row.
 */
export default function EmiDealsList({ items }: EmiDealsListProps) {
  // Render logic
  const groups = dealGroups(items)

  return (
    <>
      <p className="emi-sheet__lead">{copy.deals.lead}</p>
      {groups.map((g) => (
        <section key={g.id} className="emi-deals" aria-label={copy.deals.groups[g.id]}>
          <h3 className="emi-deals__title">{copy.deals.groups[g.id]}</h3>
          <ul className="emi-deals__list">
            {g.items.map((item) => (
              <EmiDealRow key={item.key} item={item} />
            ))}
          </ul>
        </section>
      ))}
    </>
  )
}
