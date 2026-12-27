import { preorderCampaignQuery, preordersOverviewQuery } from '@spa/lib/products-extras-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import CampaignForm from '@/components/preorders/campaign-form'
import NotFoundPage from '../not-found-page'

/** One pre-order campaign: the Next page's CampaignForm, unchanged. */
export default function PreorderCampaignDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/products/preorders/campaigns/$id/' })
  const { data: campaign } = useSuspenseQuery(preorderCampaignQuery(id))
  const { data } = useSuspenseQuery(preordersOverviewQuery())

  // Early returns
  if (!campaign) return <NotFoundPage />

  // Render logic
  return (
    <CampaignForm
      key={`${campaign.id}-${campaign.updatedAt.toString()}`}
      campaign={campaign}
      markets={data.markets}
      locations={data.locations}
    />
  )
}
