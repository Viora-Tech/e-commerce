'use client'

import { type PackageDimensionsCm, volumetricWeightGrams } from '@commerce/core/parcel'
import { Truck } from '@commerce/ui/icons'
import { Badge } from '@commerce/ui/shadcn/badge'
import { shippingPackagesContent } from '@/data/shipping-packages'
import { useCopy, useFormat } from '@/hooks/use-copy'

type CourierWeightPanelProps = {
  /** Null while the size is not filled in. */
  dims: PackageDimensionsCm | null
}

/** "By size": the least weight a courier charges for a package this big, as it is typed. */
export default function CourierWeightPanel({ dims }: CourierWeightPanelProps) {
  // Hooks
  const copy = useCopy(shippingPackagesContent)
  const f = useFormat()

  // Render logic
  const c = copy.bySize
  return (
    <div className="relative mt-2 flex items-center gap-3 rounded-xl max-sm:flex-wrap max-sm:gap-y-1 border border-border bg-muted px-3.5 pt-4 pb-3">
      <Badge className="absolute -top-2.5 left-3.5 rounded-sm">{c.badge}</Badge>
      <span
        aria-hidden="true"
        className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground shadow-input max-sm:hidden [&_svg]:size-5"
      >
        <Truck />
      </span>
      <p className="flex shrink-0 flex-col" aria-live="polite">
        <span className="text-period text-muted-foreground">{c.label}</span>
        <span className="text-[1.75rem] leading-8 font-semibold tracking-tight text-foreground tabular-nums">
          {dims ? copy.grams(f.number(volumetricWeightGrams(dims))) : '–'}
        </span>
      </p>
      <p className="min-w-0 text-period text-pretty text-muted-foreground max-sm:basis-full">
        {dims ? c.sum(dims.lengthCm, dims.widthCm, dims.heightCm) : c.unknown}
      </p>
    </div>
  )
}
