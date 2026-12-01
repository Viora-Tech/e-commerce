'use client'

import { siteConfig } from '@commerce/config/site'
import type { CatalogSummary } from '@commerce/core'
import PageBody from '@/components/layout/page-body'
import PageHeaderSkeleton from '@/components/layout/page-header-skeleton'
import ResourceTable from '@/components/table/resource-table'
import { catalogsContent } from '@/data/catalogs'
import { useCopy } from '@/hooks/use-copy'
import { catalogColumns } from './catalog-columns'

const NO_ROWS: CatalogSummary[] = []
const NO_ROLLOUTS: ReadonlySet<string> = new Set()
const PER_PAGE = siteConfig.ui.rowsPerPage.default

function noop() {}

/**
 * Catalogs while the route loads: the real title with Create catalog, and the real ResourceTable
 * in its loading state with the catalog columns, so nothing moves when the list arrives.
 */
export default function CatalogsSkeleton() {
  // Hooks
  const copy = useCopy(catalogsContent)

  // Render logic
  return (
    <PageBody>
      <PageHeaderSkeleton title={copy.title} actions={1} />
      <ResourceTable
        fill
        resourceName={copy.list.resource}
        columns={catalogColumns(copy, NO_ROLLOUTS)}
        items={NO_ROWS}
        getId={(c) => c.id}
        href={() => ''}
        rowActions={() => null}
        bulkActions={() => null}
        loading
        query=""
        onQueryChange={noop}
        page={1}
        perPage={PER_PAGE}
        total={0}
        onPageChange={noop}
      />
    </PageBody>
  )
}
