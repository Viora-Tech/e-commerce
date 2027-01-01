'use client'

import { siteConfig } from '@commerce/config/site'
import { FileText } from '@commerce/ui/icons'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import PageBody from '@/components/layout/page-body'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import ResourceTable from '@/components/table/resource-table'
import ViewSelect from '@/components/table/view-select'
import { pagesListContent } from '@/data/content'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import { pageColumns } from './page-columns'

function noop() {}

/**
 * Online Store › Pages while its route loads (`pages/loading.tsx`): the real "Pages" bar with a
 * stand-in for Add page, and the real ResourceTable in its loading state with the Pages columns,
 * search and view select, so the header labels and column widths do not move when the pages
 * arrive.
 */
export default function PagesListSkeleton() {
  // Hooks
  const copy = useCopy(pagesListContent)
  const fmt = useFormat()

  // Render logic
  return (
    <PageBody aria-busy="true">
      <MarketsTopBar
        section={{ label: copy.title, href: routes.onlineStore.pages(), icon: FileText }}
        actions={<Skeleton className="h-8 w-24 rounded-md" />}
      />
      <ResourceTable
        fill
        resourceName={copy.resource}
        columns={pageColumns(copy, fmt)}
        items={[]}
        getId={(p) => p.id}
        href={() => ''}
        rowActions={() => null}
        defaultHidden={['template']}
        loading
        query=""
        onQueryChange={noop}
        views={
          <ViewSelect<null>
            value={null}
            onChange={noop}
            options={[{ value: null, label: copy.tabs.all }]}
            pending
          />
        }
        page={1}
        perPage={siteConfig.ui.rowsPerPage.default}
        total={0}
        onPageChange={noop}
        onPerPageChange={noop}
      />
    </PageBody>
  )
}
