'use client'

import { MAX_BLOCK_DEPTH, type TemplateSection } from '@commerce/core/theme'
import { cn } from '@commerce/ui/lib/utils'
import { SortableList } from '@commerce/ui/sortable'
import { useState } from 'react'
import { sectionSortLabels } from '@/data/customize'
import { customizeLayersContent } from '@/data/customize-layers'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_META, LAYER_DROP_LINE, LAYER_NEST } from '@/lib/customize-chrome'
import { sectionName } from '@/lib/customize-insert'
import { useCustomizePuck } from '@/lib/customize-puck'
import { reorderActions, slotTakesBlocks } from '@/lib/customize-slots'
import AddSectionPopover from './add-section-popover'
import SectionTreeItem from './section-tree-item'

type SlotZoneListProps = {
  /** Puck zone of the slot: `<parentId>:<propPath>`. */
  zone: string
  /** Shown above the rows when the block has several slots ("Column 2", "Tab: Shipping"). */
  label: string | null
  items: TemplateSection[]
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
export default function SlotZoneList({ zone, label, items, parentName, depth }: SlotZoneListProps) {
  // Hooks
  const nestCopy = useCopy(customizeLayersContent.nesting)
  const dispatch = useCustomizePuck((s) => s.dispatch)
  const selector = useCustomizePuck((s) => s.appState.ui.itemSelector)
  const components = useCustomizePuck((s) => s.config.components)
  const [initialIds] = useState(() => new Set(items.map((s) => s.props.id)))

  // Helpers
  const labelOf = (type: string) => components[type]?.label ?? type

  // Event handlers
  const handleReorder = (next: Item[]) => {
    const actions = reorderActions(
      zone,
      items.map((s) => s.props.id),
      next.map((i) => i.id),
    )
    for (const action of actions) dispatch(action)
  }

  // Render logic
  const rows: Item[] = items.map((section) => ({ id: section.props.id, section }))
  const count = items.length

  return (
    <div className={LAYER_NEST}>
      {label ? <p className={cn('px-2 pt-1.5 pb-0.5', CHROME_META)}>{label}</p> : null}
      {/* The first row inserts at the start, as Shopify's top "Add block" does. */}
      <AddSectionPopover
        zone={zone}
        group={null}
        index={0}
        count={count}
        slot
        disabledReason={slotTakesBlocks(depth) ? undefined : nestCopy.limit(MAX_BLOCK_DEPTH)}
      />
      <SortableList
        items={rows}
        onReorder={handleReorder}
        getTitle={(i) => sectionName(i.section, labelOf(i.section.type))}
        labels={sectionSortLabels}
        className="flex flex-col gap-0.5"
        itemClassName={LAYER_DROP_LINE}
        renderItem={(item, { handle }) => {
          const index = rows.indexOf(item)
          return (
            <SectionTreeItem
              section={item.section}
              zone={zone}
              group={null}
              index={index}
              count={count}
              label={labelOf(item.section.type)}
              selected={selector?.zone === zone && selector.index === index}
              locked={false}
              handle={handle}
              isNew={!initialIds.has(item.id)}
              parentName={parentName}
              depth={depth}
            />
          )
        }}
      />
    </div>
  )
}
