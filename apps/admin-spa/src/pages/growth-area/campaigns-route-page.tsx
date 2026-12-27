import { campaignsQuery } from '@spa/lib/growth-queries'
import { shellQuery } from '@spa/lib/shell-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useSearch } from '@tanstack/react-router'
import CampaignsPage from '@/components/growth/campaigns/campaigns-page'
import CampaignsTabs from '@/components/growth/campaigns/campaigns-tabs'
import LinksPage from '@/components/growth/links/links-page'

/** Growth › Campaigns and its Tracking links tab (`?tab=links`): the Next page's two halves. */
export default function CampaignsRoutePage() {
  // Hooks
  const { tab } = useSearch({ from: '/_admin/growth/campaigns/' })
  const { data: shell } = useSuspenseQuery(shellQuery())

  // Early returns
  if (tab === 'links') {
    return (
      <LinksPage storefrontOrigin={shell.storefrontUrl} tabs={<CampaignsTabs value="links" />} />
    )
  }

  // Render logic
  return <CampaignsTab />
}

/** The Campaigns tab, read only when it is the one open. */
function CampaignsTab() {
  // Hooks
  const { data } = useSuspenseQuery(campaignsQuery())

  // Render logic
  return (
    <CampaignsPage
      campaigns={data.campaigns}
      performance={data.performance}
      tabs={<CampaignsTabs value="campaigns" />}
    />
  )
}
