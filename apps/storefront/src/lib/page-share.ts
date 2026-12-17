import 'server-only'
import type { Metadata } from 'next'
import { storeShareImages } from './share-image'

type SharedPage = {
  title: string
  description: string
  /** The store's name. */
  siteName: string
  /** The page's canonical path; left out where there is none (a 404). */
  url?: string | undefined
}

/**
 * Title, description and link preview of a page that has only a title of its own (the collections
 * list, track order, rewards, the 404). Without `openGraph` and `twitter` here Next keeps the
 * layout's, so a shared link carried the home page's name and text.
 */
export async function pageShare(
  storeId: string,
  { title, description, siteName, url }: SharedPage,
): Promise<Metadata> {
  const images = await storeShareImages(storeId)
  return {
    title,
    description,
    ...(url ? { alternates: { canonical: url } } : {}),
    openGraph: {
      type: 'website',
      siteName,
      ...(url ? { url } : {}),
      title,
      description,
      images,
    },
    twitter: { card: images ? 'summary_large_image' : 'summary', title, description, images },
  }
}
