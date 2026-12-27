import { contentHubQuery } from '@spa/lib/content-queries'
import ContentHubPage from '@spa/pages/content-area/content-hub-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/content/loading'
import Missing from '@/app/(admin)/not-found'

export const Route = createFileRoute('/_admin/content/')({
  loader: ({ context }) => storeGuard(() => context.queryClient.ensureQueryData(contentHubQuery())),
  head: () => ({ meta: [{ title: 'Content' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: ContentHubPage,
})
