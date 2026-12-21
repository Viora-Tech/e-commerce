import { blocksSectionsContent as sc } from '../../data/blocks-theme-sections'
import type { CardCollection } from '../../types'
import Picture from '../picture'
import ProductImagePlaceholder from '../product-image-placeholder'
import { CARD, CARD_RATIO, COLLECTION_CARD } from './blocks-commerce-styles'
import type { CardRatio } from './blocks-product-card'

export type CollectionTextPosition = 'below' | 'overlay'

type BlocksCollectionCardProps = {
  /** Null: an editor-only stand-in (no collection chosen, or none in the store yet). */
  collection: CardCollection | null
  ratio?: CardRatio | undefined
  textPosition?: CollectionTextPosition | undefined
  showCount?: boolean | undefined
}

/**
 * The Blocks theme's collection card: the collection's picture with its name (and how many
 * products it has) under it, or over it on a dark wash, all one link to the collection.
 */
export default function BlocksCollectionCard({
  collection,
  ratio = 'portrait',
  textPosition = 'below',
  showCount = true,
}: BlocksCollectionCardProps) {
  // Render logic
  const box = `${CARD.media} ${CARD_RATIO[ratio] ?? CARD_RATIO.portrait}`
  const title = collection?.title ?? sc.card.placeholderCollection
  const count = showCount && collection ? sc.card.productCount(collection.productCount) : null
  const picture = collection?.imageUrl ? (
    <Picture
      image={{ url: collection.imageUrl, alt: null, variants: collection.imageVariants }}
      alt=""
      fill
      sizes="(min-width: 48rem) 50vw, 100vw"
    />
  ) : (
    <div className={CARD.placeholder}>
      <ProductImagePlaceholder />
    </div>
  )
  const href = collection ? `/collections/${collection.handle}` : undefined
  const Root = href ? 'a' : 'div'

  // Early returns
  if (textPosition === 'overlay') {
    return (
      <Root
        href={href}
        data-slot="collection-card"
        data-placeholder={collection ? undefined : ''}
        className={`${COLLECTION_CARD.overlayRoot} ${CARD_RATIO[ratio] ?? CARD_RATIO.portrait}`}
      >
        <div className={`${CARD.media} h-full`}>{picture}</div>
        <span className={COLLECTION_CARD.wash} />
        <span className={COLLECTION_CARD.overlayText}>
          <span className={COLLECTION_CARD.title}>{title}</span>
          {count ? <span className={COLLECTION_CARD.count}>{count}</span> : null}
        </span>
      </Root>
    )
  }

  return (
    <Root
      href={href}
      data-slot="collection-card"
      data-placeholder={collection ? undefined : ''}
      className={COLLECTION_CARD.root}
    >
      <div className={box}>{picture}</div>
      <span className={CARD.body}>
        <span className={COLLECTION_CARD.title}>{title}</span>
        {count ? (
          <span className={`${COLLECTION_CARD.count} text-(--muted-foreground)`}>{count}</span>
        ) : null}
      </span>
    </Root>
  )
}
