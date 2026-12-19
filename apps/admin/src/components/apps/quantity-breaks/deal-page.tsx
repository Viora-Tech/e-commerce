'use client'

import type { AppPageProps } from '@/apps/registry'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import EmptyState from '@/components/layout/empty-state'
import PageHeader from '@/components/layout/page-header'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import DealEditor from './deal-editor'

const loadDeal = async (id: string | undefined) =>
  id && id !== 'new' ? await api.quantityBreaks.get({ id }) : { deal: null, numbers: null }

/** A new deal (`deals/new`) or one to change (`deals/<id>`). */
export default function QuantityBreakDealPage({ params }: AppPageProps) {
  // Hooks
  const { deal: copy } = useCopy(quantityBreaksContent)
  const { data, failed, notFound, retry } = useLoad(() => loadDeal(params.id), [params.id])

  // Early returns
  if (failed) {
    const back = { label: copy.back, href: routes.apps.page('quantity-breaks', 'deals') }
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title={copy.back} back={back} />
        {notFound ? (
          <EmptyState variant="page" heading={copy.notFound} />
        ) : (
          <LoadFailedState size="page" heading={copy.loadFailed} failed={failed} onRetry={retry} />
        )}
      </div>
    )
  }
  if (!data) return <SectionPageSkeleton cards={3} title={copy.back} />

  // Render logic
  return (
    <DealEditor
      key={data.deal ? String(data.deal.updatedAt) : 'new'}
      deal={data.deal}
      numbers={data.numbers}
      onSaved={retry}
    />
  )
}
