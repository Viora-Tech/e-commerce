'use client'

import { Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import type { MouseEvent } from 'react'

type InspectorRemoveProps = {
  /** "Remove section" or "Remove block". */
  label: string
  /** Names what goes, for screen readers ("Remove Hero"). */
  ariaLabel: string
  onRemove: (e: MouseEvent<HTMLButtonElement>) => void
}

/**
 * The red "Remove section" / "Remove block" at the foot of the right panel, centred with its trash
 * icon (Figma "Editor sidebars · Shopify copy", frames 8 and 9).
 */
export default function InspectorRemove({ label, ariaLabel, onRemove }: InspectorRemoveProps) {
  // Render logic
  return (
    <div className="shrink-0 border-t border-border px-4 py-3">
      <Button
        variant="ghost"
        size="sm"
        className="w-full justify-center text-danger hover:bg-danger-soft hover:text-danger"
        onClick={onRemove}
        aria-label={ariaLabel}
      >
        <Trash2 aria-hidden className="size-4" />
        {label}
      </Button>
    </div>
  )
}
