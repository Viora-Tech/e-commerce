import MetaAdsCampaignRoutePage from '@spa/pages/sales-channels-area/meta-ads-campaign-route-page'
import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/sales-channels/social/[channel]/loading'
import { metaAdsContent } from '@/data/meta-ads'

export const Route = createFileRoute(
  '/_admin/sales-channels/social/$channel/ads/campaigns/$campaignId/',
)({
  // Only under the Meta page (`/social/meta/ads`).
  beforeLoad: ({ params }) => {
    if (params.channel !== 'meta') throw notFound()
  },
  head: () => ({ meta: [{ title: metaAdsContent.campaigns.title }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: MetaAdsCampaignRoutePage,
})
