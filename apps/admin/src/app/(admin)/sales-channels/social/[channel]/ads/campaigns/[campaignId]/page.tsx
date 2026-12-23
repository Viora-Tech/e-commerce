import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import MetaAdsCampaignPage from '@/components/sales-channels/meta-ads/meta-ads-campaign-page'
import { metaAdsContent } from '@/data/meta-ads'

type PageProps = { params: Promise<{ channel: string; campaignId: string }> }

export const metadata: Metadata = { title: metaAdsContent.campaigns.title }

/** Ads results › one campaign: its ad sets, ads, orders and budget hint. */
export default async function Page({ params }: PageProps) {
  const { channel, campaignId } = await params
  if (channel !== 'meta') notFound()
  return <MetaAdsCampaignPage campaignId={decodeURIComponent(campaignId)} />
}
