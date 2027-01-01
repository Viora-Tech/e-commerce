'use client'

import { volumetricWeightGrams } from '@commerce/core/parcel'
import { shippingPackagesContent } from '@/data/shipping-packages'
import { useCopy, useFormat } from '@/hooks/use-copy'
import type { SavedPackage } from './package-form'

type PackageSizeCardProps = {
  /** "Now" or "After". */
  caption: string
  saved: SavedPackage
}

/** One side of the delete popup's before and after: the package and what couriers count it as. */
export default function PackageSizeCard({ caption, saved }: PackageSizeCardProps) {
  // Hooks
  const copy = useCopy(shippingPackagesContent)
  const f = useFormat()

  // Render logic
  return (
    <div className="flex min-w-0 flex-col rounded-lg border border-border bg-muted px-3.5 py-3">
      <span className="text-period text-muted-foreground">{caption}</span>
      <span className="truncate text-body-strong text-foreground" title={saved.name}>
        {saved.name}
      </span>
      <span className="text-period text-muted-foreground tabular-nums">
        {copy.size(saved.lengthCm, saved.widthCm, saved.heightCm)}
      </span>
      <span className="mt-1 text-section-title text-foreground tabular-nums">
        {copy.grams(f.number(volumetricWeightGrams(saved)))}
      </span>
    </div>
  )
}
