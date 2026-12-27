import { inboxHomeQuery } from '@spa/lib/sales-channels-queries'
import InboxHomeRoutePage from '@spa/pages/sales-channels-area/inbox-home-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/sales-channels/inbox/loading'

export const Route = createFileRoute('/_admin/sales-channels/inbox/')({
  // The Metrics period (`?days=`) picks what the home reads.
  loaderDeps: ({ search }) => ({ days: (search as { days?: string | string[] }).days }),
  loader: ({ context, deps }) =>
    storeGuard(() => context.queryClient.ensureQueryData(inboxHomeQuery(deps.days))),
  head: () => ({ meta: [{ title: 'Inbox' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: InboxHomeRoutePage,
})
