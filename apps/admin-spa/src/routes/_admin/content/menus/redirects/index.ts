import { redirectsQuery } from '@spa/lib/content-queries'
import RedirectsPage from '@spa/pages/content-area/redirects-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/content/menus/redirects/loading'
import Missing from '@/app/(admin)/not-found'

export const Route = createFileRoute('/_admin/content/menus/redirects/')({
  loader: ({ context }) => storeGuard(() => context.queryClient.ensureQueryData(redirectsQuery())),
  head: () => ({ meta: [{ title: 'URL redirects' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: RedirectsPage,
})
