'use client'

import { BREAK_LOOK, QuantityBreakCards } from '@commerce/blocks/quantity-breaks'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { type DealForm, idsOf, previewDeal } from './deal-form'

type DealPreviewCardProps = { form: DealForm }

/** The storefront's default light theme tokens the cards read (`blocks/src/styles/base.css`). */
const THEME =
  '[--background:#ffffff] [--foreground:#1f1f21] [--muted-foreground:#6b6b6e] [--border:#e5e5e5] [--primary:#1f1f21] [--primary-foreground:#ffffff] [--color-success:#1f7a3d]'

/**
 * The storefront's own tier cards for the unsaved deal, on the first product it covers with its
 * real price and options, drawn on the store's default light theme.
 */
export default function DealPreviewCard({ form }: DealPreviewCardProps) {
  // Hooks
  const { preview: copy } = useCopy(quantityBreaksContent)
  const { data, failed, loading, retry } = useLoad(
    () => api.quantityBreaks.preview({ appliesTo: form.appliesTo, appliesToIds: idsOf(form) }),
    [form.appliesTo, idsOf(form).join()],
  )

  // Render logic
  const deal = previewDeal(form)
  return (
    <DataCard title={copy.title} subtitle={copy.subtitle} className="h-auto">
      {failed ? (
        <LoadFailedState heading={copy.failed} failed={failed} onRetry={retry} />
      ) : loading && !data ? (
        <DataCardSkeleton fields={0} lines={4} />
      ) : data && deal ? (
        <div
          className={`${THEME} rounded-lg border border-line bg-(--background) p-4 text-(--foreground)`}
        >
          <p className="mb-3 truncate text-caption text-(--muted-foreground)">
            {data.product.title}
          </p>
          <QuantityBreakCards
            key={`${data.product.id}:${deal.defaultQuantity}`}
            deal={deal}
            product={data.product}
            look={BREAK_LOOK}
          />
        </div>
      ) : (
        <p className="text-body text-muted-foreground">{copy.none}</p>
      )}
      <p className="mt-3 text-caption text-muted-foreground">{copy.look}</p>
    </DataCard>
  )
}
