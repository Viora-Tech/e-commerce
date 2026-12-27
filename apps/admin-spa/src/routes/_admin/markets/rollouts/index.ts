import { rolloutsQuery } from '@spa/lib/markets-queries'
import RolloutsListPage from '@spa/pages/markets-area/rollouts-list-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/markets/rollouts/loading'

export const Route = createFileRoute('/_admin/markets/rollouts/')({
  loader: ({ context }) => storeGuard(() => context.queryClient.ensureQueryData(rolloutsQuery())),
  head: () => ({ meta: [{ title: 'Rollouts' }] }),
  pendingComponent: Pending,
  component: RolloutsListPage,
})
