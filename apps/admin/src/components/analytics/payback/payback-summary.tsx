import type { PaybackSummary as Summary } from '@commerce/api'
import StatusChip from '@/components/layout/status-chip'
import { productPaybackContent } from '@/data/product-payback'
import { useCopy } from '@/hooks/use-copy'
import { formatCell } from '@/lib/report-format'
import PaybackStatCard from './payback-stat-card'

type PaybackSummaryProps = { summary: Summary }

/** Invested in stock, earned back, payback and cash in unsold stock, for the whole business. */
export default function PaybackSummary({ summary }: PaybackSummaryProps) {
  // Hooks
  const copy = useCopy(productPaybackContent)

  // Render logic
  const c = copy.cards
  return (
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
  )
}
