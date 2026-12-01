'use client'

import { siteConfig } from '@commerce/config/site'
import { Folder } from '@commerce/ui/icons'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { campaignColumns } from '@/components/growth/campaigns/campaign-columns'
import CampaignsTabs from '@/components/growth/campaigns/campaigns-tabs'
import PageBody from '@/components/layout/page-body'
import ResourceTable from '@/components/table/resource-table'
import { campaignReportContent, campaignsContent } from '@/data/marketing-campaigns'
import { useCopy, useFormat } from '@/hooks/use-copy'

function noop() {}

/**
 * Campaigns while the route loads: the slim "Campaigns" bar with its two buttons, the Campaigns |
 * Tracking links tabs and the table with the real campaign columns.
 */
export default function CampaignsSkeleton() {
  // Hooks
  const copy = useCopy(campaignsContent)
  const reportCopy = useCopy(campaignReportContent)
  const fmt = useFormat()

  // Render logic
  return (
    <PageBody>
      <div className="flex min-h-8 items-center gap-2 text-body">
        <Folder aria-hidden="true" className="size-4 text-muted-foreground" />
        <span className="flex-1 font-semibold text-ink-strong">{copy.title}</span>
        <Skeleton className="h-9 w-44 rounded-lg" />
        <Skeleton className="h-9 w-36 rounded-lg" />
      </div>
      <CampaignsTabs value="campaigns" />
      <ResourceTable
        resourceName={copy.resource}
        columns={campaignColumns(copy, fmt, reportCopy.rate)}
        items={[]}
        getId={(c) => c.id}
        href={() => ''}
        rowActions={() => null}
        loading
        query=""
        onQueryChange={noop}
        page={1}
        perPage={siteConfig.ui.rowsPerPage.default}
        total={0}
        onPageChange={noop}
        onPerPageChange={noop}
        selectable={false}
      />
    </PageBody>
  )
}
