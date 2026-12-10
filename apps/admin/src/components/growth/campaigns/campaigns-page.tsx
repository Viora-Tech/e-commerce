'use client'

import type { CampaignPerformanceRow } from '@commerce/api'
import { siteConfig } from '@commerce/config/site'
import { Folder } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { type ReactNode, useState } from 'react'
import AnalyticsTopBar from '@/components/analytics/analytics-top-bar'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import ResourceTable from '@/components/table/resource-table'
import ViewSelect from '@/components/table/view-select'
import { growthCampaignTabsContent } from '@/data/growth-home'
import { campaignReportContent, campaignsContent } from '@/data/marketing-campaigns'
import { useCopy, useFormat } from '@/hooks/use-copy'
import type { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import { campaignColumns } from './campaign-columns'
import CampaignRowMenu from './campaign-row-menu'
import CampaignsIntro from './campaigns-intro'
import CreateCampaignMenu from './create-campaign-menu'
import TrackedCampaignsCard from './tracked-campaigns-card'

type Item = Awaited<ReturnType<typeof api.marketing.campaigns.list>>[number]
type Tab = 'sent' | 'scheduled' | 'draft'

type CampaignsPageProps = {
  campaigns: Item[]
  /** Sessions and sales since 1 January for our sends and tracking-link campaigns. */
  performance: CampaignPerformanceRow[]
  /** Campaigns | Tracking links, under the header. */
  tabs?: ReactNode
}

function inStatus(campaigns: Item[], status: Tab): number {
  return campaigns.filter((c) => c.status === status).length
}

/**
 * Growth > Campaigns, as Shopify's: the slim "Campaigns" bar (Marketing automations and Create
 * campaign on the right), our Campaigns | Tracking links tabs, then every email and WhatsApp
 * campaign with its results and this year's sessions and sales, and the campaigns found on
 * tracking links. With none yet, Shopify's intro card with the marketing apps band.
 */
export default function CampaignsPage({ campaigns, performance, tabs }: CampaignsPageProps) {
  // Hooks
  const copy = useCopy(campaignsContent)
  const tabsCopy = useCopy(growthCampaignTabsContent)
  const reportCopy = useCopy(campaignReportContent)
  const fmt = useFormat()
  const [tab, setTab] = useState<Tab | null>(null)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState<number>(siteConfig.ui.rowsPerPage.default)

  // Render logic
  const ytd = new Map(performance.flatMap((r) => (r.id ? [[r.id, r] as const] : [])))
  const tracked = performance.filter((r) => r.kind === 'utm')
  const topBar = (
    <AnalyticsTopBar
      section={{ label: copy.title, href: routes.growth.campaigns(), icon: Folder }}
      actions={
        <>
          <Button
            variant="outline"
            render={<Link href={routes.growth.automations()} />}
            nativeButton={false}
          >
            {tabsCopy.automations}
          </Button>
          <CreateCampaignMenu />
        </>
      }
    />
  )

  if (campaigns.length === 0) {
    return (
      <PageBody>
        {topBar}
        {tabs}
        <CampaignsIntro />
        <TrackedCampaignsCard rows={tracked} />
      </PageBody>
    )
  }

  const q = query.trim().toLowerCase()
  const filtered = campaigns.filter(
    (c) => (!tab || c.status === tab) && (!q || c.name.toLowerCase().includes(q)),
  )
  const items = filtered.slice((page - 1) * perPage, page * perPage)

  return (
    <PageBody>
      {topBar}
      {tabs}
      <ResourceTable
        resourceName={copy.resource}
        columns={campaignColumns(copy, fmt, reportCopy.rate, { rows: ytd, copy: tabsCopy })}
        items={items}
        getId={(c) => c.id}
        href={(c) => routes.growth.campaign(c.id)}
        rowActions={(c) => <CampaignRowMenu campaign={c} />}
        query={query}
        onQueryChange={(next) => {
          setQuery(next)
          setPage(1)
        }}
        onClearAll={() => {
          setQuery('')
          setTab(null)
          setPage(1)
        }}
        views={
          <ViewSelect
            value={tab}
            onChange={(next) => {
              setTab(next)
              setPage(1)
            }}
            options={[
              { value: null, label: copy.tabs.all, count: campaigns.length },
              { value: 'sent' as const, label: copy.tabs.sent, count: inStatus(campaigns, 'sent') },
              {
                value: 'scheduled' as const,
                label: copy.tabs.scheduled,
                count: inStatus(campaigns, 'scheduled'),
              },
              {
                value: 'draft' as const,
                label: copy.tabs.draft,
                count: inStatus(campaigns, 'draft'),
              },
            ]}
          />
        }
        page={page}
        perPage={perPage}
        onPerPageChange={(next) => {
          setPerPage(next)
          setPage(1)
        }}
        total={filtered.length}
        onPageChange={setPage}
        selectable={false}
        empty={{ heading: copy.empty.heading }}
      />
      <TrackedCampaignsCard rows={tracked} />
    </PageBody>
  )
}
