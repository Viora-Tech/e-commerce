import { createFileRoute, notFound } from '@tanstack/react-router'
import Missing from '@/app/(admin)/not-found'
import Pending from '@/app/(admin)/sales-channels/social/[channel]/loading'
import MetaAdsCampaignsPage from '@/components/sales-channels/meta-ads/meta-ads-campaigns-page'
import { metaAdsContent } from '@/data/meta-ads'

export const Route = createFileRoute('/_admin/sales-channels/social/$channel/ads/campaigns/')({
  // Only under the Meta page (`/social/meta/ads`).
  beforeLoad: ({ params }) => {
    if (params.channel !== 'meta') throw notFound()
  },
  head: () => ({ meta: [{ title: metaAdsContent.campaigns.title }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: MetaAdsCampaignsPage,
})
