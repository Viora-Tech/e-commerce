'use client'

import type { ReportRow, PaybackSummary as Summary } from '@commerce/api'
import { Card } from '@commerce/ui/shadcn/card'
import { useState } from 'react'
import PillTabs from '@/components/layout/pill-tabs'
import { productPaybackContent } from '@/data/product-payback'
import { useCopy } from '@/hooks/use-copy'
import {
  DEFAULT_SORT,
  filterRows,
  nextSort,
  type PaybackFilter,
  type PaybackSortKey,
  sortRows,
} from './payback-rows'
import PaybackSummary from './payback-summary'
import PaybackTable from './payback-table'

type PaybackViewProps = {
  rows: ReportRow[]
  summary: Summary
}

/**
 * Product payback: four summary cards for the whole business, then the products table with
 * All / Paid back / Not yet / Slow / Loss / No cost filters and sortable columns. All time, so no range bar.
 */
export default function PaybackView({ rows, summary }: PaybackViewProps) {
  // Hooks
  const copy = useCopy(productPaybackContent)
  const [filter, setFilter] = useState<PaybackFilter>('all')
  const [sort, setSort] = useState(DEFAULT_SORT)

  // Helpers
  const count = (which: PaybackFilter) => filterRows(rows, which).length

  // Event handlers
  const handleSort = (key: PaybackSortKey) => setSort((s) => nextSort(s, key))

  // Render logic
  const f = copy.filters
  const tabs = (['all', 'paid', 'notYet', 'slow', 'loss', 'noCost'] as const).map((value) => ({
    value,
    label: f[value],
    count: count(value),
  }))
  const shown = sortRows(filterRows(rows, filter), sort)

  return (
    <div className="flex flex-col gap-4">
      <PaybackSummary summary={summary} onShowNoCost={() => setFilter('noCost')} />
      <Card className="gap-0 overflow-hidden rounded-lg p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
          <PillTabs tabs={tabs} value={filter} onChange={setFilter} label={f.label} />
          <p className="text-caption text-muted-foreground">{copy.allTime}</p>
        </div>
        <PaybackTable rows={shown} sort={sort} onSort={handleSort} />
      </Card>
    </div>
  )
}
