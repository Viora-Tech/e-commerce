'use client'

import { X } from '@commerce/ui/icons'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import type { ReactNode } from 'react'
import Link from '@/components/layout/link'
import ProductThumb from '@/components/products/product-thumb'
import { collectionDetailContent } from '@/data/collections'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { PickedProduct } from './form-state'

type CollectionProductRowProps = {
  product: PickedProduct
  /** Its place in the whole collection (1 is first). */
  position: number
  /** The drag grip (manual order); left out elsewhere. */
  handle?: ReactNode
  /** Manual collections: the row checkbox for removing several at once. */
  selected?: boolean | undefined
  onSelect?: ((on: boolean) => void) | undefined
  /** Opens "Move to position", which can cross pages where dragging cannot. */
  onMove?: (() => void) | undefined
  /** Manual collections can drop a product from the list. */
  onRemove?: (() => void) | undefined
}

/** One row of Shopify's list view: grip, checkbox, position, thumbnail and title. */
export default function CollectionProductRow({
  product,
  position,
  handle,
  selected,
  onSelect,
  onMove,
  onRemove,
}: CollectionProductRowProps) {
  // Hooks
  const { products: copy, items } = useCopy(collectionDetailContent)

  // Render logic
  return (
    <div className="group/row flex min-h-12 items-center gap-3 bg-card px-4 py-1.5">
      <span className="flex w-4 shrink-0 justify-center">{handle}</span>
      {onSelect ? (
        <Checkbox
          checked={Boolean(selected)}
          onCheckedChange={(on) => onSelect(Boolean(on))}
          aria-label={items.select(product.title)}
        />
      ) : null}
      {onMove ? (
        <button
          type="button"
          onClick={onMove}
          aria-label={copy.move.button(position, product.title)}
          title={copy.move.title(product.title)}
          className="w-7 shrink-0 rounded-md py-1 text-center text-caption text-muted-foreground tabular-nums transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {position}.
        </button>
      ) : (
        <span className="w-7 shrink-0 text-center text-caption text-muted-foreground tabular-nums">
          {position}.
        </span>
      )}
      <ProductThumb url={product.imageUrl} />
      <Link
        href={routes.products.detail(product.id)}
        className="min-w-0 flex-1 truncate text-body text-ink-strong hover:underline"
      >
        {product.title}
      </Link>
      {onRemove ? (
        <button
          type="button"
          aria-label={copy.remove}
          title={copy.remove}
          onClick={onRemove}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-4" aria-hidden />
        </button>
      ) : null}
    </div>
  )
}
