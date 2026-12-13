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
  /** The section the items belong to, for the glyph of items without a picture of their own. */
  parentType: string
  parentHandle?: string | undefined
}

type Item = LiquidBlockRow & { id: string }

/** Laid out like the slots' "Add block" row (`AddSectionPopover`), so every list ends alike. */
const ADD_ROW = cn(
  'group/add flex h-8 w-full items-center gap-2 rounded-lg pl-[1.375rem] text-left text-caption font-normal text-muted-foreground data-[popup-open]:bg-muted/60 data-[popup-open]:text-foreground',
  CHROME_ROW_HOVER,
  CHROME_TRANSITION,
  CHROME_FOCUS,
)

/**
 * A section's list items under its Layers row (an imported Shopify section's blocks, or the
 * social links, slides and payment methods of our own sections): each item by its own text,
 * draggable, with hide and a ⋯ menu (duplicate, remove), then "Add block" at the end (a menu when
 * the list allows more than one type), the way a slot's blocks are listed. A hidden item stays
 * listed, dimmed. Clicking one opens its settings alone.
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
  parentType,
  parentHandle,
}: LiquidSectionBlocksProps) {
  // Hooks
  const copy = useCopy(customizeContent.tree)

  // Render logic
  const addIcon = (
    <span className="flex size-5 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 group-hover/add:text-primary motion-reduce:transition-none">
      <Plus aria-hidden className="size-4" />
    </span>
  )
  const items: Item[] = rows

  return (
    // The hairline on the left is the tree's indent guide, lined up under the parent's chevron.
    <div className="ml-6 flex flex-col border-l border-border/80 pl-1.5">
      <SortableList
        items={items}
        onReorder={(next) => onReorder(next.map((r) => r.id))}
        getTitle={(row) => row.title}
        labels={arrayItemSortLabels}
        className="flex flex-col gap-0.5 pt-1"
        renderItem={(row, { handle }) => (
          <LayerItemRow
            row={row}
            handle={handle}
            active={row.id === activeId}
            parentType={parentType}
            parentHandle={parentHandle}
            canDuplicate={canAdd}
            onSelect={() => onSelect(row)}
            onToggleHidden={() => onToggleHidden(row.index)}
            onDuplicate={() => onDuplicate(row.index)}
            onRemove={() => onRemove(row.index)}
          />
        )}
      />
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
    </div>
  )
}
