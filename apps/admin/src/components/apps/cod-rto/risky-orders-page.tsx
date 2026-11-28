'use client'

import { RISK_ORDER_FILTERS, type RiskOrderFilter } from '@commerce/core/cod-rto'
import { cn } from '@commerce/ui/lib/utils'
import { Label } from '@commerce/ui/shadcn/label'
import { Switch } from '@commerce/ui/shadcn/switch'
import { useState } from 'react'
import PageHeader from '@/components/layout/page-header'
import StatusChip from '@/components/layout/status-chip'
import ResourceTable, { type ResourceColumnSpec } from '@/components/table/resource-table'
import ViewSelect from '@/components/table/view-select'
import { appsContent } from '@/data/apps'
import { codRtoContent } from '@/data/cod-rto'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { PAGE_FILL_CHAIN } from '@/lib/page-fill'
import { routes } from '@/lib/routes'
import RiskChip from './risk-chip'

type Row = Awaited<ReturnType<typeof api.codRto.orders>>['items'][number]

const PER_PAGE = 25

/**
 * Orders the score calls risky, and COD orders waiting for (or past) the customer's answer, in
 * the list layout Loyalty's Members and Back in stock's Sign-ups use: the view select and search
 * in the table's own toolbar, "Only orders not shipped" in the header.
 */
export default function RiskyOrdersPage() {
  // Hooks
  const copy = useCopy(codRtoContent)
  const apps = useCopy(appsContent)
  const f = useFormat()
  const [filter, setFilter] = useState<RiskOrderFilter>('medium')
  const [openOnly, setOpenOnly] = useState(true)
  const [page, setPage] = useState(1)
  const [query, setQuery] = useState('')
  const { data, failed, retry } = useLoad(
    () => api.codRto.orders({ filter, openOnly, page, perPage: PER_PAGE }),
    [filter, openOnly, page],
  )

  // Event handlers
  const handleFilter = (next: RiskOrderFilter) => {
    setFilter(next)
    setPage(1)
  }

  const handleOpenOnly = (on: boolean) => {
    setOpenOnly(on)
    setPage(1)
  }

  // Render logic
  const c = copy.orders
  const columns: ResourceColumnSpec<Row>[] = [
    {
      id: 'order',
      title: c.columns.order,
      hideable: false,
      align: 'start',
      render: (o) => <span className="font-medium">#{o.number}</span>,
    },
    {
      id: 'customer',
      title: c.columns.customer,
      align: 'start',
      render: (o) => o.customerName || o.email || c.guest,
    },
    {
      id: 'total',
      title: c.columns.total,
      align: 'end',
      render: (o) => <span className="tabular-nums">{f.money(o.totalPaise)}</span>,
    },
    {
      id: 'payment',
      title: c.columns.payment,
      render: (o) => (o.paymentMethod === 'cod' ? c.cod : c.prepaid),
    },
    {
      id: 'risk',
      title: c.columns.risk,
      render: (o) =>
        o.level ? (
          <RiskChip level={o.level} label={copy.levels[o.level] ?? o.level} score={o.score} />
        ) : null,
    },
    {
      id: 'answer',
      title: c.columns.answer,
      render: (o) =>
        o.verification ? (
          <StatusChip
            variant="dot"
            tone={o.verification === 'unconfirmed' ? 'attention' : 'neutral'}
          >
            {copy.verification[o.verification] ?? o.verification}
          </StatusChip>
        ) : null,
    },
    {
      id: 'placed',
      title: c.columns.placed,
      render: (o) => <span className="text-muted-foreground">{f.date(o.placedAt)}</span>,
    },
  ]
  // Search narrows the orders on this page (number, customer or email); the view picks the rest.
  const needle = query.trim().toLowerCase().replace(/^#/, '')
  const rows = (data?.items ?? []).filter(
    (o) =>
      !needle ||
      String(o.number).includes(needle) ||
      (o.customerName ?? '').toLowerCase().includes(needle) ||
      (o.email ?? '').toLowerCase().includes(needle),
  )

  return (
    <div className={cn('flex flex-col gap-5', PAGE_FILL_CHAIN)}>
      <PageHeader
        title={c.title}
        summary={c.subtitle}
        actions={
          <div className="flex items-center gap-2">
            <Switch id="risky-open-only" checked={openOnly} onCheckedChange={handleOpenOnly} />
            <Label htmlFor="risky-open-only" className="text-body">
              {c.openOnly}
            </Label>
          </div>
        }
      />
      <ResourceTable
        fill
        resourceName={c.resource}
        columns={columns}
        items={rows}
        getId={(o) => o.id}
        href={(o) => routes.orders.detail(o.id)}
        selectable={false}
        loading={data === null && !failed}
        error={failed ? { heading: apps.couldNotLoad.orders, onRetry: retry } : undefined}
        query={query}
        onQueryChange={setQuery}
        views={
          <ViewSelect
            value={filter}
            label={c.viewLabel}
            onChange={handleFilter}
            options={RISK_ORDER_FILTERS.map((v) => ({ value: v, label: c.tabs[v] ?? v }))}
          />
        }
        page={page}
        perPage={PER_PAGE}
        total={data?.total ?? 0}
        onPageChange={setPage}
        empty={{ heading: c.empty }}
        noResults={needle ? { heading: c.noResults } : undefined}
      />
    </div>
  )
}
