'use client'

import type { PackageKind } from '@commerce/core'
import { cn } from '@commerce/ui/lib/utils'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import { shippingPackagesContent } from '@/data/shipping-packages'
import { useCopy } from '@/hooks/use-copy'
import PackagePicture from './package-picture'

type PackageTypeTilesProps = {
  /** The id of the "Type" label. */
  labelledBy: string
  value: PackageKind
  onChange: (kind: PackageKind) => void
}

const KINDS: readonly PackageKind[] = ['box', 'envelope', 'soft_package']

/** Box, Envelope or Soft package as three pictures; one is always picked. */
export default function PackageTypeTiles({ labelledBy, value, onChange }: PackageTypeTilesProps) {
  // Hooks
  const copy = useCopy(shippingPackagesContent)

  // Event handlers
  const handleChange = (next: unknown[]) => {
    // Pressing the picked one again empties the group: it stays picked.
    const kind = next[0] as PackageKind | undefined
    if (kind) onChange(kind)
  }

  // Render logic
  return (
    <ToggleGroup
      aria-labelledby={labelledBy}
      variant="outline"
      value={[value]}
      onValueChange={handleChange}
      className="grid w-full grid-cols-3 items-stretch"
    >
      {KINDS.map((kind) => (
        <ToggleGroupItem
          key={kind}
          value={kind}
          className={cn(
            'h-auto min-w-0 flex-col gap-1 rounded-xl border-border bg-muted/50 px-2 py-3 whitespace-normal text-muted-foreground [&_svg]:opacity-60',
            'aria-pressed:border-foreground aria-pressed:text-foreground aria-pressed:inset-ring aria-pressed:inset-ring-foreground aria-pressed:[&_svg]:opacity-100',
          )}
        >
          <PackagePicture kind={kind} size="tile" />
          {copy.kinds[kind]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
