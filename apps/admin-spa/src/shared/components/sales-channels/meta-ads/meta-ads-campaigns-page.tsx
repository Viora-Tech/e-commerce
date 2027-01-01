'use client'

import { ExternalLink, InfoIcon as Info } from '@commerce/ui/icons'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import KeyValueList from '@/components/layout/key-value-list'
import PageBody from '@/components/layout/page-body'
import PageHeader from '@/components/layout/page-header'
import ResourceTable from '@/components/table/resource-table'
import ViewSelect from '@/components/table/view-select'
import { metaAdsContent } from '@/data/meta-ads'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { adsManagerUrl, campaignStatus, perRupeeText, withRange } from '@/lib/meta-ads'
import { routes } from '@/lib/routes'
import { parseRowsPerPage } from '@/lib/rows-per-page'
import AdsRangeBar from './ads-range-bar'
import { campaignColumns } from './campaign-columns'
import MetaTabs from './meta-tabs'
import { useAdsRange } from './use-ads-range'

type View = 'all' | 'active' | 'paused' | 'losing'

/** Figma 1428:25606: every campaign in a sortable table, its totals, and Meta's count beside ours. */
export default function MetaAdsCampaignsPage() {
  // Hooks
  const copy = useCopy(metaAdsContent)
  const f = useFormat()
  const [range, setRange] = useAdsRange()
  const [view, setView] = useState<View>('all')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(() => parseRowsPerPage(null))
  const { data, failed, loading, retry } = useLoad(
    () => api.metaAds.report({ from: range.from, to: range.to }),
    [range.from, range.to],
  )

  // Event handlers
  const handleView = (v: View) => {
    setView(v)
    setPage(1)
  }
  const handleQuery = (q: string) => {
    setQuery(q)
    setPage(1)
  }

  // Helpers
  const inView = (v: View) =>
    (data?.campaigns ?? []).filter((r) =>
      v === 'all' ? true : v === 'losing' ? r.hint === 'lower' : campaignStatus(r.status) === v,
    )

  // Render logic
  const c = copy.campaigns
  const all = data?.campaigns ?? []
  const asked = query.trim().toLowerCase()
  const found = inView(view).filter((r) => !asked || r.name.toLowerCase().includes(asked))
  const rangeQuery = withRange('', range)
  const totals = data?.totals
  const ours = totals ? totals.orders + totals.pendingOrders : 0

  return (
    <PageBody width="detail">
      <MetaTabs />
      <PageHeader
        title={c.title}
        summary={c.subtitle}
        back={{ label: copy.title, href: `${routes.salesChannels.metaAds()}${rangeQuery}` }}
        actions={
          <Button
            variant="secondary"
            nativeButton={false}
            render={<a href={adsManagerUrl(null)} target="_blank" rel="noreferrer" />}
          >
            <ExternalLink data-icon="inline-start" />
            {copy.openAdsManager}
          </Button>
        }
      />
      <AdsRangeBar range={range} onChange={setRange} />
      <ResourceTable
        resourceName={c.resource}
        columns={campaignColumns(copy, f)}
        items={found.slice((page - 1) * perPage, page * perPage)}
        getId={(r) => r.id}
        href={(r) => `${routes.salesChannels.metaAdsCampaign(r.id)}${rangeQuery}`}
        loading={loading}
        query={query}
        onQueryChange={handleQuery}
        views={
          <ViewSelect<View>
            value={view}
            onChange={handleView}
            formatCount={f.number}
            options={(['all', 'active', 'paused', 'losing'] as const).map((v) => ({
              value: v,
              label: c.views[v],
              count: inView(v).length,
            }))}
          />
        }
        page={page}
        perPage={perPage}
        total={found.length}
        onPageChange={setPage}
        onPerPageChange={(n) => {
          setPerPage(parseRowsPerPage(n))
          setPage(1)
        }}
        error={failed ? { onRetry: retry } : undefined}
        empty={{ heading: c.empty, body: c.emptyBody }}
      />
      {totals ? (
        <div className="grid gap-6 md:grid-cols-2">
          <KeyValueList
            variant="grid"
            rows={[
              { label: c.total(all.length), value: '', strong: true },
              { label: c.columns.spend, value: f.moneyWhole(totals.spendWithGstPaise) },
              { label: c.columns.orders, value: f.number(totals.orders) },
              { label: c.columns.sales, value: f.moneyWhole(totals.salesPaise) },
              {
                label: c.columns.perRupee,
                value: perRupeeText(totals.returnPerRupee, f.money, copy.none),
              },
              {
                label: c.columns.costPerOrder,
                value:
                  totals.costPerOrderPaise === null
                    ? copy.none
                    : f.moneyWhole(totals.costPerOrderPaise),
              },
            ]}
          />
          <Alert tone="info">
            <Info />
            <AlertTitle>{copy.metaVsOurs.title(totals.metaPurchases, ours)}</AlertTitle>
            <AlertDescription>{copy.metaVsOurs.body}</AlertDescription>
          </Alert>
        </div>
      ) : null}
    </PageBody>
  )
}
