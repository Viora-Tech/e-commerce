'use client'

import { MAX_BLOCK_DEPTH, type TemplateSection } from '@commerce/core/theme'
import { cn } from '@commerce/ui/lib/utils'
import { SortableList } from '@commerce/ui/sortable'
import { type ReactNode, useState } from 'react'
import { sectionSortLabels } from '@/data/customize'
import { customizeLayersContent } from '@/data/customize-layers'
import { useCopy } from '@/hooks/use-copy'
import {
  CHROME_FOCUS,
  CHROME_META,
  LAYER_ADD_ROW,
  LAYER_DROP_LINE,
  LAYER_NEST,
} from '@/lib/customize-chrome'
import { insertActions, sectionName } from '@/lib/customize-insert'
import { keepsLayer, useLayerSearch } from '@/lib/customize-layer-search'
import { useCustomizePuck } from '@/lib/customize-puck'
import { reorderActions, slotTakesBlocks } from '@/lib/customize-slots'
import AddSectionPopover from './add-section-popover'
import LayerAddIcon from './layer-add-icon'
import NoGrip from './no-grip'
import SectionTreeItem from './section-tree-item'

type SlotZoneListProps = {
  /** Puck zone of the slot: `<parentId>:<propPath>`. */
  zone: string
  /** Shown above the rows when the block has several slots ("Column 2", "Tab: Shipping"). */
  label: string | null
  items: TemplateSection[]
  /** The slot takes one kind of block: its add row says so and adds one at the end at once. */
  add?: { type: string; label: string } | undefined
  /** The rows go by this and their number ("Column 1"). */
  itemLabel?: string | undefined
  /** The container's block id. */
  parentId: string
  /** Name of the container, for "Move out of …". */
  parentName: string
  /** The block level of this slot's rows (1 for a section's own slot). */
  depth: number
}

type Item = { id: string; section: TemplateSection }

/**
 * One slot of a container in the Sections tree: "⊕ Add block" first (Shopify), then its blocks
 * as draggable rows (reordering is a Puck `reorder` on the slot's zone) with an insert line
 * between rows. Rows are full tree items, so containers nest, up to `MAX_BLOCK_DEPTH` levels:
 * a slot deeper than that greys its "Add block".
 */
export default function SlotZoneList({
  zone,
  label,
  items,
  add,
  itemLabel,
  parentId,
  parentName,
  depth,
}: SlotZoneListProps) {
  // Hooks
  const nestCopy = useCopy(customizeLayersContent.nesting)
  const dispatch = useCustomizePuck((s) => s.dispatch)
  const selector = useCustomizePuck((s) => s.appState.ui.itemSelector)
  const components = useCustomizePuck((s) => s.config.components)
  const search = useLayerSearch()
  const [initialIds] = useState(() => new Set(items.map((s) => s.props.id)))

  // Helpers
  const labelOf = (type: string) => components[type]?.label ?? type
  const rowLabel = (section: TemplateSection, index: number) =>
    itemLabel ? `${itemLabel} ${index + 1}` : labelOf(section.type)

  const renderRow = (section: TemplateSection, index: number, handle: ReactNode) => (
    <SectionTreeItem
      key={section.props.id}
      section={section}
      zone={zone}
      group={null}
      index={index}
      count={items.length}
      label={rowLabel(section, index)}
      selected={selector?.zone === zone && selector.index === index}
      locked={false}
      handle={handle}
      isNew={!initialIds.has(section.props.id)}
      parentName={parentName}
      depth={depth}
    />
  )

  // Event handlers
  const handleReorder = (next: Item[]) => {
    const actions = reorderActions(
      zone,
      items.map((s) => s.props.id),
      next.map((i) => i.id),
    )
    for (const action of actions) dispatch(action)
  }

  const handleAdd = (type: string) => {
    for (const action of insertActions({ zone, index: items.length }, type, items.length))
      dispatch(action)
  }

  // Early returns
  // Searching: only the rows that match, or hold a match, with nothing to drag or add.
  if (search?.parents.has(parentId)) {
    const kept = items.flatMap((section, i) =>
      keepsLayer(search, section.props.id) ? [renderRow(section, i, <NoGrip />)] : [],
    )
    return kept.length > 0 ? <div className={LAYER_NEST}>{kept}</div> : null
  }

  // Render logic
  const rows: Item[] = items.map((section) => ({ id: section.props.id, section }))
  const count = items.length
  return (
    <div className={LAYER_NEST}>
      {label ? <p className={cn('px-2 pt-1.5 pb-0.5', CHROME_META)}>{label}</p> : null}
      {add && slotTakesBlocks(depth) ? (
        <button
          type="button"
          onClick={() => handleAdd(add.type)}
          className={cn(LAYER_ADD_ROW, CHROME_FOCUS)}
        >
          <LayerAddIcon />
          {add.label}
        </button>
      ) : (
        <AddSectionPopover
          zone={zone}
          group={null}
          index={0}
          count={count}
          slot
          disabledReason={slotTakesBlocks(depth) ? undefined : nestCopy.limit(MAX_BLOCK_DEPTH)}
        />
      )}
      <SortableList
        items={rows}
        onReorder={handleReorder}
        getTitle={(i) => sectionName(i.section, rowLabel(i.section, rows.indexOf(i)))}
        labels={sectionSortLabels}
        className="flex flex-col gap-0.5"
        itemClassName={LAYER_DROP_LINE}
        renderItem={(item, { handle }) => renderRow(item.section, rows.indexOf(item), handle)}
      />
    </div>
  )
}
