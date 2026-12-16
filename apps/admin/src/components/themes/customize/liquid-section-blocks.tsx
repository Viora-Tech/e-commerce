'use client'

import { cn } from '@commerce/ui/lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { SortableList } from '@commerce/ui/sortable'
import type { ReactNode } from 'react'
import { arrayItemSortLabels, customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS, LAYER_ADD_ROW, LAYER_NEST } from '@/lib/customize-chrome'
import { layerItemKey, useLayerSearch } from '@/lib/customize-layer-search'
import type { LiquidBlockRow, LiquidBlockType } from '@/lib/customize-liquid-tree'
import LayerAddIcon from './layer-add-icon'
import LayerItemRow from './layer-item-row'
import NoGrip from './no-grip'

type LiquidSectionBlocksProps = {
  rows: LiquidBlockRow[]
  /** What can be added; types that name their own row (`addLabel`) get one each, not a menu. */
  types: (LiquidBlockType & { addLabel?: string | undefined })[]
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
  /** That section's block id. */
  parentId: string
}

type Item = LiquidBlockRow & { id: string }

/** The same "⊕ Add block" row a slot starts with (`AddSectionPopover`), so every list starts alike. */
const ADD_ROW = cn(LAYER_ADD_ROW, CHROME_FOCUS)

/**
 * A section's list items under its Layers row (an imported Shopify section's blocks, or the
 * social links, slides and payment methods of our own sections): each item by its own text,
 * draggable, with hide and a ⋯ menu (duplicate, remove), under a muted "⊕ Add block" first row (a
 * menu when the list allows more than one type), the way a slot's blocks are listed. A hidden item stays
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
  parentId,
}: LiquidSectionBlocksProps) {
  // Hooks
  const search = useLayerSearch()
  const copy = useCopy(customizeContent.tree)

  // Helpers
  const renderRow = (row: LiquidBlockRow, handle: ReactNode) => (
    <LayerItemRow
      key={row.id}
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
  )

  // Early returns
  // Searching: only the items that match, with nothing to drag or add.
  if (search?.parents.has(parentId)) {
    const kept = rows.filter((row) => search.hits.has(layerItemKey(parentId, row.id)))
    return kept.length > 0 ? (
      <div className={LAYER_NEST}>{kept.map((row) => renderRow(row, <NoGrip />))}</div>
    ) : null
  }

  // Render logic
  const addIcon = <LayerAddIcon />
  const items: Item[] = rows
  const named = types.length > 0 && types.every((t) => t.addLabel)
  return (
    // One 0.75rem step per level, no guide line (Shopify).
    <div className={LAYER_NEST}>
      {canAdd && named
        ? types.map((t) => (
            <button key={t.type} type="button" onClick={() => onAdd(t.type)} className={ADD_ROW}>
              {addIcon}
              {t.addLabel}
            </button>
          ))
        : null}
      {canAdd && !named && types.length === 1 && types[0] ? (
        <button type="button" onClick={() => onAdd(types[0]?.type ?? '')} className={ADD_ROW}>
          {addIcon}
          {copy.addBlock}
        </button>
      ) : null}
      {canAdd && !named && types.length > 1 ? (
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
        className="flex flex-col gap-0.5"
        renderItem={(row, { handle }) => renderRow(row, handle)}
      />
    </div>
  )
}
