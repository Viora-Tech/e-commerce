import { useParams } from '@tanstack/react-router'
import MetaAdsCampaignPage from '@/components/sales-channels/meta-ads/meta-ads-campaign-page'

/** Ads results › one campaign: the Next page's MetaAdsCampaignPage, unchanged. */
export default function MetaAdsCampaignRoutePage() {
  // Hooks
  const { campaignId } = useParams({
    from: '/_admin/sales-channels/social/$channel/ads/campaigns/$campaignId/',
  })

  // Render logic
  return <MetaAdsCampaignPage campaignId={decodeURIComponent(campaignId)} />
}
