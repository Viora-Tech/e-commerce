'use client'

import type { MarketView } from '@commerce/core'
import { Eye, EyeOff, Pencil, Trash2 } from '@commerce/ui/icons'
import ActionMenu from '@/components/layout/action-menu'
import { marketsContent } from '@/data/markets'
import { useCopy } from '@/hooks/use-copy'

type MarketRowActionsProps = {
  market: MarketView
  switching: boolean
  onEdit: () => void
  onDelete: () => void
  onToggle: (enabled: boolean) => void
}

/** A market row's kebab: Edit, then Active/Draft, then Delete (the primary keeps only Edit). */
export default function MarketRowActions({
  market: m,
  switching,
  onEdit,
  onDelete,
  onToggle,
}: MarketRowActionsProps) {
  // Hooks
  const copy = useCopy(marketsContent)

  return (
    <ActionMenu
      label={copy.actions.label}
      items={[
        { label: copy.actions.edit, icon: Pencil, onSelect: onEdit },
        {
          label: m.enabled ? copy.actions.turnOff : copy.actions.turnOn,
          icon: m.enabled ? EyeOff : Eye,
          hidden: m.isPrimary,
          disabled: switching,
          onSelect: () => onToggle(!m.enabled),
        },
        {
          label: copy.actions.delete,
          icon: Trash2,
          destructive: true,
          hidden: m.isPrimary,
          onSelect: onDelete,
        },
      ]}
    />
  )
}
