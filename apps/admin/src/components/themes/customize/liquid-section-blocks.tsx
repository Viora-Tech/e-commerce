'use client'

import { Plus } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { SortableList } from '@commerce/ui/sortable'
import { arrayItemSortLabels, customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS, CHROME_ROW_HOVER, CHROME_TRANSITION } from '@/lib/customize-chrome'
import type { LiquidBlockRow, LiquidBlockType } from '@/lib/customize-liquid-tree'
import LayerItemRow from './layer-item-row'

type LiquidSectionBlocksProps = {
  rows: LiquidBlockRow[]
  types: LiquidBlockType[]
  canAdd: boolean
  /** The block whose settings the inspector shows, if it is one of these. */
  activeId: string | null
  onSelect: (row: LiquidBlockRow) => void
  onAdd: (type: string) => void
  onToggleHidden: (index: number) => void
  onDuplicate: (index: number) => void
  onRemove: (index: number) => void
  onReorder: (ids: string[]) => void
}

type Item = LiquidBlockRow & { id: string }

const ADD_ROW = cn(
  'flex h-8 w-full items-center gap-2 rounded-lg pl-2 text-left text-caption font-medium text-link data-[popup-open]:bg-muted/60',
  CHROME_ROW_HOVER,
  CHROME_TRANSITION,
  CHROME_FOCUS,
)

/**
 * An imported Shopify section's blocks under its Layers row, the way Shopify's editor lists
 * them: "Add block" first (a menu when the schema allows more than one type), then each block
 * by its own text with its type after it, draggable, with hide and a ⋯ menu (duplicate,
 * remove). A hidden block stays listed, dimmed. Clicking one opens its settings alone.
 */
export default function LiquidSectionBlocks({
  rows,
  types,
  canAdd,
  activeId,
  onSelect,
  onAdd,
  onToggleHidden,
  onDuplicate,
  onRemove,
  onReorder,
}: LiquidSectionBlocksProps) {
  // Hooks
  const copy = useCopy(customizeContent.tree)

  // Render logic
  const addIcon = (
    <span className="flex size-4 shrink-0 items-center justify-center rounded-full border border-current">
      <Plus aria-hidden className="size-2.5" />
    </span>
  )
  const items: Item[] = rows

  return (
    // The hairline on the left is the tree's indent guide, lined up under the parent's chevron.
    <div className="ml-6 flex flex-col border-l border-border/80 py-0.5 pl-1.5">
      {canAdd && types.length === 1 && types[0] ? (
        <button type="button" onClick={() => onAdd(types[0]?.type ?? '')} className={ADD_ROW}>
          {addIcon}
          {copy.addBlock}
        </button>
      ) : null}
      {canAdd && types.length > 1 ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button type="button" className={ADD_ROW}>
                {addIcon}
                {copy.addBlock}
              </button>
            }
          />
          <DropdownMenuContent align="start" side="right" className="max-h-80 min-w-44">
            {types.map((t) => (
              <DropdownMenuItem key={t.type} onClick={() => onAdd(t.type)}>
                {t.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <SortableList
        items={items}
        onReorder={(next) => onReorder(next.map((r) => r.id))}
        getTitle={(row) => row.title}
        labels={arrayItemSortLabels}
        className="flex flex-col"
        renderItem={(row, { handle }) => (
          <LayerItemRow
            row={row}
            handle={handle}
            active={row.id === activeId}
            canDuplicate={canAdd}
            onSelect={() => onSelect(row)}
            onToggleHidden={() => onToggleHidden(row.index)}
            onDuplicate={() => onDuplicate(row.index)}
            onRemove={() => onRemove(row.index)}
          />
        )}
      />
    </div>
  )
}
