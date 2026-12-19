'use client'

import { siteConfig } from '@commerce/config/site'
import { SERIAL_TABS } from '@commerce/core/serials'
import ListPageSkeleton from '@/components/layout/list-page-skeleton'
import PillTabs from '@/components/layout/pill-tabs'
import SerialCards from '@/components/serials/serial-cards'
import { type SerialRow, serialColumns } from '@/components/serials/serial-columns'
import ResourceTable from '@/components/table/resource-table'
import { serialsContent } from '@/data/serials'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { SERIAL_DEFAULT_SORT } from '@/lib/serial-list'

/* Export, Import serials, Add serials. */
const HEADER_ACTIONS = 3
const NO_ROWS: SerialRow[] = []

function noop() {}

/** Serial numbers while the route loads: the real title, card labels, tabs and columns. */
export default function SerialsSkeleton() {
  // Hooks
  const copy = useCopy(serialsContent)
  const fmt = useFormat()

  // Render logic
  const table = (
    <ResourceTable
      resourceName={copy.resource}
      columns={serialColumns(copy, fmt)}
      items={NO_ROWS}
      getId={(r) => r.id}
      href={() => ''}
      loading
      query=""
      onQueryChange={noop}
      defaultSort={SERIAL_DEFAULT_SORT}
      tabs={
        <PillTabs value="all" tabs={SERIAL_TABS.map((t) => ({ value: t, label: copy.tabs[t] }))} />
      }
      page={1}
      perPage={siteConfig.ui.rowsPerPage.default}
      total={0}
      onPageChange={noop}
      onPerPageChange={noop}
    />
  )

  return (
    <ListPageSkeleton
      title={copy.heading}
      actions={HEADER_ACTIONS}
      controls={<SerialCards totals={null} onMissing={noop} />}
      tiles={0}
      table={table}
    />
  )
}
