import { campaignSetupQuery } from '@spa/lib/growth-queries'
import CampaignNewPage from '@spa/pages/growth-area/campaign-new-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/growth/campaigns/new/loading'

export const Route = createFileRoute('/_admin/growth/campaigns/new/')({
  loader: ({ context }) =>
    storeGuard(() => context.queryClient.ensureQueryData(campaignSetupQuery())),
  head: () => ({ meta: [{ title: 'New campaign' }] }),
  pendingComponent: Pending,
  component: CampaignNewPage,
})
