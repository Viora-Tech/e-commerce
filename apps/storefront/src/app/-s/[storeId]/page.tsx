import { parsePreferences } from '@commerce/core'
import type { Metadata } from 'next'
import JsonLd from '@/components/seo/json-ld'
import { homeIdentity } from '@/lib/home-identity'
import { marketCanonical, requestOrigin, storeGraph } from '@/lib/seo'
import { storeShareImages } from '@/lib/share-image'
import { layoutData } from '@/lib/store-layout'
import { renderTemplate } from '@/lib/template-render'

type Params = { params: Promise<{ storeId: string }> }

// Title, description and social image as the layout writes them (Online Store > Preferences),
// plus this page's own `og:url`.
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { storeId } = await params
  const canonical = await marketCanonical('/')
  const s = (await layoutData(storeId)).current
  if (!s) return { alternates: { canonical } }
  const { seo } = parsePreferences(s.preferences)
  return {
    alternates: { canonical },
    openGraph: {
      type: 'website',
      siteName: s.name,
      url: canonical,
      title: seo.title || s.name,
      description: seo.description || undefined,
      images: await storeShareImages(storeId),
    },
  }
}

export default async function Home({ params }: Params) {
  const { storeId } = await params
  const origin = await requestOrigin()
  const [identity, page] = await Promise.all([
    homeIdentity(storeId, origin),
    renderTemplate(storeId, 'home'),
  ])
  // The sections come first so a theme's `main > section:first-child` rules (the hero
  // painting without a reveal) see the first section, as on Shopify.
  return (
    <>
      {page}
      <JsonLd data={storeGraph(identity)} />
    </>
  )
}
