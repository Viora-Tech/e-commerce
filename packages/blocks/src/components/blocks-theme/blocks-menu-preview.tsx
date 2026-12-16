import { useEffect, useState } from 'react'
import { blocksHeaderContent as copy } from '../../data/blocks-header'
import { cx } from '../../slot-types'
import Icon from '../icon'
import { PREVIEW } from './blocks-header-styles'
import BlocksMiniPrice from './blocks-mini-price'
import { type CollectionPreview, collectionPreview } from './collection-preview'

type BlocksMenuPreviewProps = {
  collection: string
  /** Shown while `collection` has no products. */
  fallback: string
  active: boolean
}

const TILES = 3

/**
 * Three products of a collection beside a menu panel's links, with a link to all of them. Asked
 * for only once the panel is about to open; the last one stays while the next loads.
 */
export default function BlocksMenuPreview({
  collection,
  fallback,
  active,
}: BlocksMenuPreviewProps) {
  // Hooks
  const [shown, setShown] = useState<CollectionPreview | null>(null)
  useEffect(() => {
    if (!active) return
    let current = true
    const show = async () => {
      const own = await collectionPreview(collection, TILES)
      const found = own?.products.length ? own : await collectionPreview(fallback, TILES)
      if (current && found?.products.length) setShown(found)
    }
    void show()
    return () => {
      current = false
    }
  }, [collection, fallback, active])

  // Early returns
  if (!shown) {
    return (
      <div className={PREVIEW.zone} aria-hidden="true">
        <div className={cx(PREVIEW.grid, PREVIEW.waiting, 'mt-9!')}>
          {Array.from({ length: TILES }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: empty boxes, nothing tells them apart.
            <span key={i} className={PREVIEW.media} />
          ))}
        </div>
      </div>
    )
  }

  // Render logic
  return (
    <div className={PREVIEW.zone}>
      <a href={`/collections/${encodeURIComponent(shown.handle)}`} className={PREVIEW.more}>
        {copy.viewAllOf(shown.title)}
        <Icon name="arrow" size={14} />
      </a>
      <ul className={PREVIEW.grid}>
        {shown.products.map((p) => (
          <li key={p.handle} className="min-w-0">
            <a href={`/products/${encodeURIComponent(p.handle)}`} className={PREVIEW.tile}>
              <span className={PREVIEW.media}>
                {p.image ? <img src={p.image.url} alt={p.image.alt ?? ''} loading="lazy" /> : null}
              </span>
              <span className={PREVIEW.title}>{p.title}</span>
              <BlocksMiniPrice price={p.pricePaise} was={p.mrpPaise} />
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}
