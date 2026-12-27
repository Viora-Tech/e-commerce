import { campaignSetupQuery } from '@spa/lib/growth-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import CampaignEditor from '@/components/growth/campaigns/campaign-editor'

/** New campaign (`?kind=whatsapp`, `?segment=<id>`): the Next page's CampaignEditor, unchanged. */
export default function CampaignNewPage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(campaignSetupQuery())

  // Render logic
  return (
    <CampaignEditor
      campaign={null}
      kind={search.kind === 'whatsapp' ? 'whatsapp' : 'email'}
      segments={data.setup.segments}
      storeName={data.setup.storeName}
      storefrontUrl={data.setup.storefrontUrl}
      merchantEmail={data.merchantEmail}
      setup={data.setup}
      segmentId={data.setup.segments.find((s) => s.id === search.segment)?.id ?? null}
    />
  )
}
