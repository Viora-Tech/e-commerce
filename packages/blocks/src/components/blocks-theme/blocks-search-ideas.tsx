import { useEffect, useState } from 'react'
import { blocksHeaderContent } from '../../data/blocks-header'
import { safeHref } from '../../slot-types'
import { SEARCH_PANEL } from './blocks-header-styles'
import type { BlocksMenuLink } from './blocks-menu'
import BlocksMiniRow from './blocks-mini-row'
import { type CollectionPreview, collectionPreview } from './collection-preview'

type BlocksSearchIdeasProps = {
  popular: string[]
  brands: BlocksMenuLink[]
  collection: string
}

const copy = blocksHeaderContent.search
const PRODUCTS = 6
const COLLECTIONS = 4
const BRANDS = 10

/** What the search panel offers before anything is typed. */
export default function BlocksSearchIdeas({ popular, brands, collection }: BlocksSearchIdeasProps) {
  // Hooks
  const [shown, setShown] = useState<CollectionPreview | null>(null)
  useEffect(() => {
    let current = true
    const show = async () => {
      const found = await collectionPreview(collection || 'all', PRODUCTS, COLLECTIONS)
      if (current) setShown(found)
    }
    void show()
    return () => {
      current = false
    }
  }, [collection])

  // Render logic
  const words = [
    {
      title: copy.popular,
      links: popular.map((q) => ({ label: q, href: `/search?q=${encodeURIComponent(q)}` })),
    },
    { title: copy.brands, links: brands.slice(0, BRANDS) },
  ].filter((group) => group.links.length)
  const products = shown?.products ?? []
  const collections = shown?.collections ?? []

  return (
    <div className={SEARCH_PANEL.columns}>
      <div className={SEARCH_PANEL.words}>
        {words.map((group) => (
          <div key={group.title}>
            <p className={SEARCH_PANEL.heading}>{group.title}</p>
            <ul className={SEARCH_PANEL.pills}>
              {group.links.map((link) => (
                <li key={`${link.href}|${link.label}`}>
                  <a href={safeHref(link.href) ?? '#'} className={SEARCH_PANEL.pill}>
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {products.length ? (
        <div>
          <p className={SEARCH_PANEL.heading}>{copy.products}</p>
          <ul className={SEARCH_PANEL.rows}>
            {products.map((p) => (
              <BlocksMiniRow key={p.handle} product={p} />
            ))}
          </ul>
        </div>
      ) : null}
      {collections.length ? (
        <div>
          <p className={SEARCH_PANEL.heading}>{copy.collections}</p>
          <ul className={SEARCH_PANEL.rows}>
            {collections.map((c) => (
              <li key={c.handle}>
                <a
                  href={`/collections/${encodeURIComponent(c.handle)}`}
                  className={SEARCH_PANEL.row}
                >
                  <span className={SEARCH_PANEL.thumb}>
                    {c.imageUrl ? <img src={c.imageUrl} alt="" loading="lazy" /> : null}
                  </span>
                  <span data-title="" className="text-sm font-medium">
                    {c.title}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
