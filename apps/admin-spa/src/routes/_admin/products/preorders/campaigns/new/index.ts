import { preordersOverviewQuery } from '@spa/lib/products-extras-queries'
import PreorderCampaignNewPage from '@spa/pages/products-area/preorder-campaign-new-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/products/preorders/campaigns/new/loading'

export const Route = createFileRoute('/_admin/products/preorders/campaigns/new/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(preordersOverviewQuery())),
  head: () => ({ meta: [{ title: 'New pre-order campaign' }] }),
  pendingComponent: Pending,
  component: PreorderCampaignNewPage,
})
