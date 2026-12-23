import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import MetaAdsCampaignsPage from '@/components/sales-channels/meta-ads/meta-ads-campaigns-page'
import { metaAdsContent } from '@/data/meta-ads'

type PageProps = { params: Promise<{ channel: string }> }

export const metadata: Metadata = { title: metaAdsContent.campaigns.title }

/** Ads results › Campaigns: every Meta campaign with its spend and real orders. */
export default async function Page({ params }: PageProps) {
  const { channel } = await params
  if (channel !== 'meta') notFound()
  return <MetaAdsCampaignsPage />
}
