'use client'

import { ImageIcon, X } from '@commerce/ui/icons'
import FallbackImage from '@/components/layout/fallback-image'
import Link from '@/components/layout/link'
import { collectionDetailContent } from '@/data/collections'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { PickedProduct } from './form-state'

type CollectionProductTileProps = {
  product: PickedProduct
  /** Its place in the whole collection (1 is first). */
  position: number
  /** Manual collections: opens "Move to position". */
  onMove?: (() => void) | undefined
  /** Manual collections can drop a product from the collection. */
  onRemove?: (() => void) | undefined
}

/** One tile of Shopify's tile view: a square picture, then "1. Title" under it. */
export default function CollectionProductTile({
  product,
  position,
  onMove,
  onRemove,
}: CollectionProductTileProps) {
  // Hooks
  const { products: copy } = useCopy(collectionDetailContent)

  // Render logic
  return (
    <div className="group/tile relative flex min-w-0 flex-col gap-1.5">
      <Link
        href={routes.products.detail(product.id)}
        className="flex aspect-square items-center justify-center overflow-hidden rounded-lg border border-border bg-media text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={product.title}
      >
        <FallbackImage
          src={product.imageUrl}
          className="size-full object-contain"
          fallback={<ImageIcon className="size-6" aria-hidden />}
        />
      </Link>
      <span className="flex min-w-0 items-baseline gap-1 text-caption text-ink-strong">
        {onMove ? (
          <button
            type="button"
            onClick={onMove}
            aria-label={copy.move.button(position, product.title)}
            title={copy.move.title(product.title)}
            className="shrink-0 rounded-sm tabular-nums hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {position}.
          </button>
        ) : (
          <span className="shrink-0 tabular-nums">{position}.</span>
        )}
        <Link
          href={routes.products.detail(product.id)}
          className="truncate hover:underline"
          title={product.title}
        >
          {product.title}
        </Link>
      </span>
      {onRemove ? (
        <button
          type="button"
          aria-label={copy.remove}
          title={copy.remove}
          onClick={onRemove}
          className="absolute top-1.5 right-1.5 flex size-6 items-center justify-center rounded-md border border-border bg-card text-muted-foreground opacity-0 transition-opacity group-hover/tile:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      ) : null}
    </div>
  )
}
