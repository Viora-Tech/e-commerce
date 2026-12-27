import { aiStatusQuery } from '@spa/lib/products-extras-queries'
import BulkWriteRoutePage from '@spa/pages/products-area/bulk-write-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, redirect } from '@tanstack/react-router'
import Pending from '@/app/(admin)/products/bulk-write/loading'
import { assistantContent } from '@/data/assistant'
import { parseBulkWriteParams } from '@/lib/bulk-write-params'
import type { SearchParams } from '@/lib/list-query'
import { routes } from '@/lib/routes'

/** Products → Write with AI: `?ids=` starts a run for those products, `?job=` reopens a run. */
export const Route = createFileRoute('/_admin/products/bulk-write/')({
  loader: ({ context, location }) =>
    storeGuard(async () => {
      const { ids, jobId } = parseBulkWriteParams(location.search as SearchParams)
      const ai = await context.queryClient.ensureQueryData(aiStatusQuery())
      if (!ai?.bulkWriter || (!jobId && ids.length === 0))
        throw redirect({ href: routes.products.list() })
    }),
  shouldReload: false,
  head: () => ({ meta: [{ title: assistantContent.bulk.title }] }),
  pendingComponent: Pending,
  component: BulkWriteRoutePage,
})
