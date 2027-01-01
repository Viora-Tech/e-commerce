'use client'

import { Badge } from '@commerce/ui/shadcn/badge'
import { shippingPackagesContent } from '@/data/shipping-packages'
import { useCopy, useFormat } from '@/hooks/use-copy'
import type { SavedPackage } from './package-form'
import PackagePicture from './package-picture'

type PackageNameCellProps = { saved: SavedPackage }

/**
 * The list's first cell: the type's picture, the name with its Main badge and the type. On a phone
 * the other columns are gone, so the size, weight, cost and use sit under the name instead.
 */
export default function PackageNameCell({ saved }: PackageNameCellProps) {
  // Hooks
  const copy = useCopy(shippingPackagesContent)
  const f = useFormat()

  // Render logic
  const facts = [
    copy.size(saved.lengthCm, saved.widthCm, saved.heightCm),
    copy.grams(f.number(saved.weightGrams)),
    saved.costPaise == null ? copy.noCostShort : f.money(saved.costPaise),
  ].join(' · ')
  return (
    <span className="flex min-w-0 items-center gap-3 max-md:items-start max-md:py-1.5">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-foreground">
        <PackagePicture kind={saved.kind} size="row" />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium" title={saved.name}>
            {saved.name}
          </span>
          {saved.isMain ? <Badge className="rounded-sm font-semibold">{copy.main}</Badge> : null}
        </span>
        <span className="truncate text-period text-muted-foreground max-md:hidden">
          {copy.kinds[saved.kind]}
        </span>
        <span className="text-period whitespace-normal text-muted-foreground md:hidden">
          {facts}
        </span>
        <span className="text-period text-muted-foreground md:hidden">
          {copy.products(saved.products)}
        </span>
      </span>
    </span>
  )
}
