import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import MetaAdsPage from '@/components/sales-channels/meta-ads/meta-ads-page'
import { metaAdsContent } from '@/data/meta-ads'

type PageProps = { params: Promise<{ channel: string }> }

export const metadata: Metadata = { title: metaAdsContent.title }

/** Sales channels › Facebook › Ads results: only under the Meta page (`/social/meta/ads`). */
export default async function Page({ params }: PageProps) {
  const { channel } = await params
  if (channel !== 'meta') notFound()
  return <MetaAdsPage />
}
