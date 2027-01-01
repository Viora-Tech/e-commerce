import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import { warrantyDetailContent } from '@/data/warranty-claims'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { AftercareCardProps } from './aftercare-types'
import RestockButton from './restock-button'
import ReturnOutcomeCard from './return-outcome-card'

/** How a settled claim ended: the new order, repaired, sent back, or the money given. */
export default function WarrantyOutcomeCard({ detail: r, more, onChanged }: AftercareCardProps) {
  // Hooks
  const { outcome: copy } = useCopy(warrantyDetailContent)

  // Early returns
  if (r.resolution === 'refund' || r.resolution === 'store_credit' || r.resolution === 'none') {
    return <ReturnOutcomeCard detail={r} onChanged={onChanged} />
  }

  // Render logic
  const replaced = r.resolution === 'exchange' ? more.newOrder : null

  return (
    <DataCard
      title={copy.title}
      action={replaced ? <RestockButton detail={r} onChanged={onChanged} /> : undefined}
    >
      <p className="text-body text-foreground">
        {replaced
          ? copy.replaced(replaced.number)
          : r.resolution === 'repair'
            ? copy.repaired
            : copy.sentBack}
      </p>
      {replaced ? (
        <Link
          href={routes.orders.detail(replaced.id)}
          className="mt-2 inline-block text-body text-link hover:underline"
        >
          {copy.open}
        </Link>
      ) : null}
    </DataCard>
  )
}
