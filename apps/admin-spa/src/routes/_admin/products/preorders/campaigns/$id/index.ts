import { preorderCampaignQuery, preordersOverviewQuery } from '@spa/lib/products-extras-queries'
import PreorderCampaignDetailPage from '@spa/pages/products-area/preorder-campaign-detail-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/products/preorders/campaigns/[id]/loading'

/** A missing campaign (another store's, or a malformed id) is a 404, not an error page. */
export const Route = createFileRoute('/_admin/products/preorders/campaigns/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      const campaign = await context.queryClient.ensureQueryData(preorderCampaignQuery(params.id))
      if (!campaign) throw notFound()
      await context.queryClient.ensureQueryData(preordersOverviewQuery())
    }),
  head: () => ({ meta: [{ title: 'Pre-order campaign' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: PreorderCampaignDetailPage,
})
