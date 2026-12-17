import { Icon } from '@commerce/blocks'
import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { collectionsContent as copy } from '@/data/collections'
import { listCollections } from '@/lib/collections'
import { storeNameFor } from '@/lib/loyalty-view'
import { pageShare } from '@/lib/page-share'
import { sectionStylesHref } from '@/lib/section-styles'
import { marketCanonical } from '@/lib/seo'
import { inStore } from '@/lib/store-context'

type Params = { params: Promise<{ storeId: string }> }

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { storeId } = await params
  const siteName = await storeNameFor(storeId)
  return pageShare(storeId, {
    siteName,
    title: copy.indexTitle,
    description: copy.indexDescription(siteName),
    url: await marketCanonical('/collections'),
  })
}

export default async function CollectionsIndex({ params }: Params) {
  const { storeId } = await params
  const collections = await inStore(storeId, (tx) => listCollections(tx))

  return (
    <section className="section-collection page-width">
      {/* The tiles use the collection-list section's styles (display: grid, square media), which
          an imported theme's page only links when it shows one of our sections; this page always
          needs them. React keeps one link per href. */}
      <link rel="stylesheet" href={sectionStylesHref()} precedence="sections" />
      <header className="collection__header">
        <h1 className="collection__title">{copy.indexTitle}</h1>
        <p className="collection__description">{copy.indexIntro}</p>
      </header>
      {collections.length === 0 ? (
        <p className="text-body">{copy.emptyIndex}</p>
      ) : (
        <ul className="collection-list__grid collection__index-grid">
          {collections.map((c) => (
            <li key={c.handle}>
              <Link href={`/collections/${c.handle}`} className="collection-list__card">
                <span className="collection-list__media">
                  {c.imageUrl ? <Image src={c.imageUrl} alt="" width={480} height={480} /> : null}
                </span>
                <span className="collection-list__info">
                  <span className="collection-list__text">
                    <span className="collection-list__title">{c.title}</span>
                    <span className="collection-list__count">
                      {copy.productCount(c.productCount)}
                    </span>
                  </span>
                  <Icon name="arrow-right" size={16} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
