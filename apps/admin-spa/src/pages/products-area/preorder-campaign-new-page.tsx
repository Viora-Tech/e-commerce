import { preordersOverviewQuery } from '@spa/lib/products-extras-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import CampaignForm from '@/components/preorders/campaign-form'

/** New pre-order campaign: the Next page's CampaignForm, unchanged. */
export default function PreorderCampaignNewPage() {
  // Hooks
  const { data } = useSuspenseQuery(preordersOverviewQuery())

  // Render logic
  return <CampaignForm campaign={null} markets={data.markets} locations={data.locations} />
}
