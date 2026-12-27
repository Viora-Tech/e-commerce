import { campaignQuery, campaignSetupQuery, isUuid } from '@spa/lib/growth-queries'
import CampaignRoutePage from '@spa/pages/growth-area/campaign-route-page'
import { storeGuard } from '@spa/shell/store-guard'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Pending from '@/app/(admin)/growth/campaigns/[id]/loading'
import Missing from '@/app/(admin)/not-found'

export const Route = createFileRoute('/_admin/growth/campaigns/$id/')({
  loader: ({ context, params }) =>
    storeGuard(async () => {
      if (!isUuid(params.id)) throw notFound()
      const [campaign] = await Promise.all([
        context.queryClient.ensureQueryData(campaignQuery(params.id)),
        context.queryClient.ensureQueryData(campaignSetupQuery()),
      ])
      if (!campaign) throw notFound()
    }),
  head: () => ({ meta: [{ title: 'Campaign' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: CampaignRoutePage,
})
