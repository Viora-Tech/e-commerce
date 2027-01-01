'use client'

import { Plus } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { menuEditorContent } from '@/data/menu-editor'
import { useCopy } from '@/hooks/use-copy'
import MenuTreeLines from './menu-tree-lines'

type MenuAddRowProps = {
  /** The parent the new item goes under; null for the top level. */
  parentTitle: string | null
  /** Level the new item lands on, for indentation and the connecting lines. */
  depth: number
  onAdd: () => void
}

/** Same 3rem steps as the item cards (MenuRowContent). */
const DEPTH_MARGIN = ['ml-0', 'ml-12', 'ml-24'] as const

/**
 * Shopify's add row: its own card at the foot of the list ("Add menu item") or at the end of an
 * open parent's children ("Add menu item to **Shop**"), with the plus in a circle.
 */
export default function MenuAddRow({ parentTitle, depth, onAdd }: MenuAddRowProps) {
  // Hooks
  const copy = useCopy(menuEditorContent)

  // Render logic
  return (
    <li className="relative list-none pt-1">
      <div className="relative">
        <MenuTreeLines depth={depth} last />
        <div className={DEPTH_MARGIN[Math.min(depth, DEPTH_MARGIN.length - 1)]}>
          <button
            type="button"
            onClick={onAdd}
            className={cn(
              'flex min-h-11 w-full items-center gap-2 rounded-lg border border-line bg-card px-3 text-left text-body text-foreground',
              'hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring',
            )}
          >
            <span className="flex size-4 shrink-0 items-center justify-center rounded-full border-[0.09375rem] border-primary text-primary">
              <Plus className="size-2.5" aria-hidden="true" />
            </span>
            {parentTitle === null ? (
              copy.addItem
            ) : (
              <span className="min-w-0 truncate">
                {copy.addChild.before}
                <span className="font-semibold">{parentTitle}</span>
                {copy.addChild.after}
              </span>
            )}
          </button>
        </div>
      </div>
    </li>
  )
}
