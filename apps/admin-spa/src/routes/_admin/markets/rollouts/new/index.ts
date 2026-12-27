import { rolloutPageQuery } from '@spa/lib/markets-queries'
import RolloutNewPage from '@spa/pages/markets-area/rollout-new-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/markets/rollouts/new/loading'

export const Route = createFileRoute('/_admin/markets/rollouts/new/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(rolloutPageQuery())),
  head: () => ({ meta: [{ title: 'New rollout' }] }),
  pendingComponent: Pending,
  component: RolloutNewPage,
})
