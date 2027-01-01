'use client'

import { CheckIcon, Copy, Pencil, Trash2 } from '@commerce/ui/icons'
import ActionMenu from '@/components/layout/action-menu'
import { shippingPackagesContent } from '@/data/shipping-packages'
import { tableContent } from '@/data/table'
import { useCopy } from '@/hooks/use-copy'
import type { SavedPackage } from './package-form'

type PackageRowMenuProps = {
  saved: SavedPackage
  /** The shop has as many packages as it may: no copy can be added. */
  full: boolean
  busy: boolean
  onEdit: () => void
  onMakeMain: () => void
  onDuplicate: () => void
  onDelete: () => void
}

/** A package's ⋯ menu. The main one cannot be made main again or deleted, so it has neither. */
export default function PackageRowMenu({
  saved,
  full,
  busy,
  onEdit,
  onMakeMain,
  onDuplicate,
  onDelete,
}: PackageRowMenuProps) {
  // Hooks
  const { menu } = useCopy(shippingPackagesContent)
  const table = useCopy(tableContent)

  // Render logic
  return (
    <ActionMenu
      label={`${table.more}: ${saved.name}`}
      trigger="kebab-vertical"
      triggerClassName="max-md:size-11"
      loading={busy}
      disabled={busy}
      items={[
        { label: menu.edit, icon: Pencil, onSelect: onEdit },
        { label: menu.makeMain, icon: CheckIcon, onSelect: onMakeMain, hidden: saved.isMain },
        { label: menu.duplicate, icon: Copy, onSelect: onDuplicate, hidden: full },
        {
          label: menu.remove,
          icon: Trash2,
          onSelect: onDelete,
          destructive: true,
          hidden: saved.isMain,
        },
      ]}
    />
  )
}
