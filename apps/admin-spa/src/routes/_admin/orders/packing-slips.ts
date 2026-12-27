import { documentKind, packingSlipsQuery } from '@spa/lib/orders-area-queries'
import PackingSlipsPage from '@spa/pages/orders-area/packing-slips-page'
import { createFileRoute } from '@tanstack/react-router'
import { documentTemplatesContent } from '@/data/document-templates'

export const Route = createFileRoute('/_admin/orders/packing-slips')({
  validateSearch: (s: Record<string, unknown>) => ({
    ids: typeof s.ids === 'string' ? s.ids : undefined,
    doc: typeof s.doc === 'string' ? s.doc : undefined,
  }),
  loaderDeps: ({ search }) => ({ ids: search.ids ?? '', doc: search.doc }),
  loader: ({ context, deps }) =>
    context.queryClient.ensureQueryData(packingSlipsQuery(deps.ids, deps.doc)),
  head: ({ match }) => ({
    meta: [{ title: documentTemplatesContent.print.titles[documentKind(match.search.doc)] }],
  }),
  component: PackingSlipsPage,
})
