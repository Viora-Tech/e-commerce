'use client'

import ProductThumb from '@/components/products/product-thumb'
import { serialAddContent } from '@/data/serials'
import { useCopy } from '@/hooks/use-copy'
import type { api } from '@/lib/api-client'
import { unitName } from './serial-columns'

/** A product (one variant) that tracks serials, with how many are in stock and missing. */
export type TrackedVariant = Awaited<ReturnType<typeof api.serials.listProducts>>[number]

type TrackedProductRowProps = {
  product: TrackedVariant
  /** Shown instead of the SKU and how many are missing. */
  note?: string
}

/** The product's picture, name and how many of its serials are missing. */
export default function TrackedProductRow({ product, note }: TrackedProductRowProps) {
  // Hooks
  const copy = useCopy(serialAddContent)

  // Render logic
  const missing = product.missing > 0 ? copy.missing(product.missing) : copy.noneMissing

  return (
    <>
      <ProductThumb url={product.imageUrl} />
      <span className="flex min-w-0 flex-1 flex-col text-left">
        <span className="truncate text-body" title={unitName(product)}>
          {unitName(product)}
        </span>
        <span className="truncate text-caption text-muted-foreground tabular-nums">
          {note ?? [product.sku, missing].filter(Boolean).join(' · ')}
        </span>
      </span>
    </>
  )
}
