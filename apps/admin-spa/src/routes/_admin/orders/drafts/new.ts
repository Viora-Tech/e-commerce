import { newDraftQuery } from '@spa/lib/drafts-queries'
import NewDraftPage from '@spa/pages/new-draft-page'
import { createFileRoute } from '@tanstack/react-router'
import { draftEditorContent } from '@/data/drafts'

export const Route = createFileRoute('/_admin/orders/drafts/new')({
  validateSearch: (s: Record<string, unknown>) => ({
    customer: typeof s.customer === 'string' ? s.customer : undefined,
  }),
  loaderDeps: ({ search }) => ({ customer: search.customer }),
  loader: ({ context, deps }) => context.queryClient.ensureQueryData(newDraftQuery(deps.customer)),
  head: () => ({ meta: [{ title: draftEditorContent.newTitle }] }),
  component: NewDraftPage,
})
