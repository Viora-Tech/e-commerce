'use client'

import { ExternalLink } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import PillTabs from '@/components/layout/pill-tabs'
import StatusChip from '@/components/layout/status-chip'
import ResourceTable, { type ResourceColumnSpec } from '@/components/table/resource-table'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import type { LoadedDeal } from './deal-form'
import DealRowMenu from './deal-row-menu'
import { dealSub, STATE_TONE, scopeLine, tiersLine } from './deal-words'
import QuantityBreakStatsStrip from './stats-strip'

const VIEWS = ['all', 'active', 'scheduled', 'ended'] as const
type View = (typeof VIEWS)[number]

const PER_PAGE = 25

/** A product page showing the newest live deal, for "View on store"; null without one. */
async function liveProductUrl(deals: LoadedDeal[]): Promise<string | null> {
  const live = deals.find((d) => d.state === 'active')
  if (!live) return null
  const [origin, shown] = await Promise.all([
    api.store.origin(),
    api.quantityBreaks.preview({ appliesTo: live.appliesTo, appliesToIds: live.appliesToIds }),
  ])
  return shown ? `${origin}/products/${shown.handle}` : null
}

/** What the search looks through. */
const says = (d: LoadedDeal) =>
  [d.name, d.title, ...d.targets.map((t) => t.title)].join('\n').toLowerCase()

/**
 * Every deal (Figma "Deals"): the 30-day numbers, All / Active / Scheduled / Ended, a search, and
 * a row per deal with what it covers, its tiers, status, added revenue and orders.
 */
export default function QuantityBreakDealsPage() {
  // Hooks
  const copy = useCopy(quantityBreaksContent)
  const f = useFormat()
  const { data, failed, retry } = useLoad(() => api.quantityBreaks.overview(), [])
  const { data: viewUrl } = useLoad(() => liveProductUrl(data?.deals ?? []), [data])
  const [view, setView] = useState<View>('all')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)

  // Helpers
  const numbers = (d: LoadedDeal) => data?.stats.byDeal[d.id]

  // Render logic
  const deals = data?.deals ?? []
  const c = copy.deals
  const create = (
    <Button
      nativeButton={false}
      render={<Link href={routes.apps.page('quantity-breaks', 'deals', 'new')} />}
    >
      {c.create}
    </Button>
  )
  const needle = query.trim().toLowerCase()
  const rows = deals.filter(
    (d) => (view === 'all' || d.state === view) && (!needle || says(d).includes(needle)),
  )
  const columns: ResourceColumnSpec<LoadedDeal>[] = [
    {
      id: 'deal',
      title: c.columns.deal,
      hideable: false,
      minWidth: 14,
      sortValue: (d) => d.name,
      render: (d) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium">{d.name}</span>
          <span className="truncate text-caption text-muted-foreground">{dealSub(d, copy, f)}</span>
        </span>
      ),
    },
    {
      id: 'appliesTo',
      title: c.columns.appliesTo,
      minWidth: 12,
      render: (d) => (
        <span className="flex min-w-0 flex-col">
          <span>{scopeLine(d.appliesTo, d.targets.length, copy)}</span>
          <span className="max-w-64 truncate text-caption text-muted-foreground">
            {d.targets.map((t) => t.title).join(', ')}
          </span>
        </span>
      ),
    },
    {
      id: 'tiers',
      title: c.columns.tiers,
      minWidth: 12,
      render: (d) => <span className="tabular-nums">{tiersLine(d.tiers, copy, f)}</span>,
    },
    {
      id: 'status',
      title: c.columns.status,
      render: (d) => <StatusChip tone={STATE_TONE[d.state]}>{copy.states[d.state]}</StatusChip>,
    },
    {
      id: 'added',
      title: c.columns.added,
      align: 'end',
      sortValue: (d) => numbers(d)?.addedPaise ?? 0,
      render: (d) => {
        const own = numbers(d)
        const shown = own ? f.moneyWhole(own.addedPaise) : copy.stats.none
        return <span className="tabular-nums">{shown}</span>
      },
    },
    {
      id: 'orders',
      title: c.columns.orders,
      align: 'end',
      sortValue: (d) => numbers(d)?.orders ?? 0,
      render: (d) => {
        const own = numbers(d)
        return <span className="tabular-nums">{own ? f.number(own.orders) : copy.stats.none}</span>
      },
    },
  ]

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={c.title}
        summary={c.summary}
        actions={
          <>
            {viewUrl ? (
              <Button
                variant="outline"
                nativeButton={false}
                render={<a href={viewUrl} target="_blank" rel="noreferrer" />}
              >
                {c.view}
                <ExternalLink aria-hidden="true" />
              </Button>
            ) : null}
            {create}
          </>
        }
      />
      {failed ? null : <QuantityBreakStatsStrip stats={data?.stats ?? null} />}
      <ResourceTable
        resourceName={c.resource}
        columns={columns}
        items={rows.slice((page - 1) * PER_PAGE, page * PER_PAGE)}
        getId={(d) => d.id}
        href={(d) => routes.apps.page('quantity-breaks', 'deals', d.id)}
        selectable={false}
        loading={data === null && !failed}
        error={failed ? { heading: c.loadFailed, onRetry: retry } : undefined}
        query={query}
        onQueryChange={(next) => {
          setQuery(next)
          setPage(1)
        }}
        tabs={
          <PillTabs
            variant="pill"
            label={c.tabsLabel}
            value={view}
            onChange={(next) => {
              setView(next)
              setPage(1)
            }}
            tabs={VIEWS.map((v) => ({
              value: v,
              label: c.tabs[v],
              count: v === 'all' ? deals.length : deals.filter((d) => d.state === v).length,
            }))}
          />
        }
        rowActions={(d) => <DealRowMenu deal={d} onChanged={retry} />}
        page={page}
        perPage={PER_PAGE}
        total={rows.length}
        onPageChange={setPage}
        empty={{ heading: c.empty, body: c.emptyBody, action: create }}
        noResults={needle || view !== 'all' ? { heading: c.noResults } : undefined}
      />
      {deals.length > 0 ? <p className="text-caption text-muted-foreground">{c.footer}</p> : null}
    </div>
  )
}
