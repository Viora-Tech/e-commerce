import type { PaybackSummary as Summary } from '@commerce/api'
import StatusChip from '@/components/layout/status-chip'
import { productPaybackContent } from '@/data/product-payback'
import { useCopy } from '@/hooks/use-copy'
import { formatCell } from '@/lib/report-format'
import PaybackStatCard from './payback-stat-card'

type PaybackSummaryProps = {
  summary: Summary
  /** Switches the table to the No cost filter. */
  onShowNoCost: () => void
}

/**
 * Invested in stock, earned back, payback and cash in unsold stock, for the whole business,
 * and a line naming the products with no cost that these totals leave out.
 */
export default function PaybackSummary({ summary, onShowNoCost }: PaybackSummaryProps) {
  // Hooks
  const copy = useCopy(productPaybackContent)

  // Render logic
  const c = copy.cards
  const noCost = summary.noCostProducts
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <PaybackStatCard
          label={c.invested}
          value={formatCell('money', summary.investedPaise)}
          note={c.investedNote}
        />
        <PaybackStatCard
          label={c.back}
          value={formatCell('money', summary.backPaise)}
          note={c.backNote}
        />
        <PaybackStatCard
          label={c.payback}
          value={formatCell('percent', summary.payback)}
          note={c.paybackNote}
          badge={
            summary.paidBack ? <StatusChip tone="success">{c.businessPaidBack}</StatusChip> : null
          }
        />
        <PaybackStatCard
          label={c.unsold}
          value={formatCell('money', summary.unsoldStockPaise)}
          note={c.unsoldNote}
        />
      </div>
      {noCost > 0 ? (
        <p className="text-caption text-muted-foreground">
          {copy.noCostNote(noCost)}{' '}
          <button
            type="button"
            onClick={onShowNoCost}
            className="font-medium text-foreground underline underline-offset-2 hover:text-primary"
          >
            {copy.noCostShow}
          </button>
        </p>
      ) : null}
    </div>
  )
}
