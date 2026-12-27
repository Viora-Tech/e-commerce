import { rolloutPageQuery, rolloutQuery } from '@spa/lib/markets-queries'
import RolloutDetailPage from '@spa/pages/markets-area/rollout-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Pending from '@/app/(admin)/markets/rollouts/[id]/loading'
import Missing from '@/app/(admin)/not-found'

/** A missing rollout (another store's, or a malformed id) is a 404, not an error page. */
export const Route = createFileRoute('/_admin/markets/rollouts/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const [found] = await Promise.all([
        context.queryClient.ensureQueryData(rolloutQuery(params.id)),
        context.queryClient.ensureQueryData(rolloutPageQuery()),
      ])
      if (!found) throw notFound()
      return { title: found.rollout.name }
    }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.title || 'Rollout' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: RolloutDetailPage,
})
