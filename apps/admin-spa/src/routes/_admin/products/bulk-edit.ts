import { bulkEditIds, bulkEditSheetQuery } from '@spa/lib/products-queries'
import ProductsBulkEditPage from '@spa/pages/products-area/products-bulk-edit-page'
import { createFileRoute } from '@tanstack/react-router'
import { bulkEditContent } from '@/data/bulk-edit'

export const Route = createFileRoute('/_admin/products/bulk-edit')({
  validateSearch: (s: Record<string, unknown>) => ({
    ids: typeof s.ids === 'string' ? s.ids : undefined,
    focus: typeof s.focus === 'string' ? s.focus : undefined,
    reason: typeof s.reason === 'string' ? s.reason : undefined,
  }),
  loaderDeps: ({ search }) => ({ ids: bulkEditIds(search.ids) }),
  loader: ({ context, deps }) =>
    deps.ids.length ? context.queryClient.ensureQueryData(bulkEditSheetQuery(deps.ids)) : null,
  head: () => ({ meta: [{ title: bulkEditContent.title }] }),
  component: ProductsBulkEditPage,
})
