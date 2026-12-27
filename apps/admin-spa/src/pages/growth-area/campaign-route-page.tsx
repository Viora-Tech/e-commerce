import { campaignQuery, campaignSetupQuery } from '@spa/lib/growth-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import CampaignEditor from '@/components/growth/campaigns/campaign-editor'
import CampaignReport from '@/components/growth/campaigns/campaign-report'
import NotFoundPage from '../not-found-page'

/** Drafts open in the editor; anything scheduled or sent opens its report (the Next page's split). */
export default function CampaignRoutePage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/growth/campaigns/$id/' })
  const { data: campaign } = useSuspenseQuery(campaignQuery(id))
  const { data } = useSuspenseQuery(campaignSetupQuery())

  // Early returns
  if (!campaign) return <NotFoundPage />
  if (campaign.status !== 'draft') {
    return (
      <CampaignReport
        campaign={campaign}
        storeName={data.setup.storeName}
        storefrontUrl={data.setup.storefrontUrl}
      />
    )
  }

  // Render logic
  return (
    <CampaignEditor
      key={campaign.updatedAt.toString()}
      campaign={campaign}
      kind={campaign.kind}
      segments={data.setup.segments}
      storeName={data.setup.storeName}
      storefrontUrl={data.setup.storefrontUrl}
      merchantEmail={data.merchantEmail}
      setup={data.setup}
    />
  )
}
