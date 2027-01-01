'use client'

import type { NodeId } from '@commerce/editor-core'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import {
  type ItemBlockRow,
  itemBlockRows,
  itemBlockTypes,
  withItemBlockAdded,
  withItemBlockDuplicated,
  withItemBlockRemoved,
  withItemBlocksOrdered,
  withItemBlockToggled,
} from '@/lib/customize-item-blocks'
import { storeItemName, useStoreMenus } from '@/lib/customize-store-menus'
import { useLiquidBlocks } from '@/lib/customize-theme-context'
import { itemPatch, itemProps } from '@/lib/own-editor/item-rows'
import { useEditor, useEditorValue, useNode, useOwnConfig } from '@/lib/own-editor/use-editor'
import LiquidSectionBlocks from '../customize/liquid-section-blocks'

type OwnItemRowsProps = {
  id: NodeId
}

/**
 * A section's list items (announcements, slides, social links) as rows under it in Layers, the
 * way the Puck editor lists them: each by its own words (`getItemSummary`), draggable, hide,
 * duplicate, remove, "Add block". Clicking one opens its settings alone (`ItemBlockInspector`).
 * Every change is the section's next settings in one editor step.
 */
export default function OwnItemRows({ id }: OwnItemRowsProps) {
  // Hooks
  const editor = useEditor()
  const config = useOwnConfig()
  const arrayCopy = useCopy(customizeContent.array)
  const storeMenus = useStoreMenus()
  const { focus, setFocus } = useLiquidBlocks()
  const node = useNode(id)
  const selected = useEditorValue((s) => s.selected === id)
  // Event handlers
  const write = (next: Record<string, unknown>) => {
    if (own) editor.setSettings(id, itemPatch(own, next))
  }
  const handleChange =
    (fn: typeof withItemBlockToggled, clearFocus = false) =>
    (index: number) => {
      const row = rows[index]
      if (!row) return
      if (clearFocus && focus?.blockId === row.id) setFocus(null)
      write(fn(props, fields, row.list, row.at))
    }
  const handleSelect = (row: ItemBlockRow) => {
    editor.select(id)
    setFocus({ sectionId: own?.sid ?? '', blockId: row.id })
  }
  const handleAdd = (list: string) => {
    const added = withItemBlockAdded(props, fields, list)
    write(added.props)
    editor.select(id)
    setFocus({ sectionId: own?.sid ?? '', blockId: added.id })
  }

  // Early returns (handlers above read these at click time)
  const own = node?.shape === 'puck' ? node : null
  const fields = own ? config.puckFieldsOf(own.type) : undefined
  const props = own ? itemProps(own) : {}
  const rows = own
    ? itemBlockRows(props, fields, arrayCopy.itemFallback, (list, item) =>
        storeItemName(storeMenus, own.type, list, item),
      )
    : []
  const types = own ? itemBlockTypes(props, fields) : []
  if (!own || (rows.length === 0 && types.length === 0)) return null

  // Render logic
  return (
    <LiquidSectionBlocks
      rows={rows}
      types={types}
      canAdd={types.length > 0}
      activeId={selected && focus?.sectionId === own.sid ? focus.blockId : null}
      onSelect={(row) => handleSelect(row as ItemBlockRow)}
      onAdd={handleAdd}
      onToggleHidden={handleChange(withItemBlockToggled)}
      onDuplicate={handleChange(withItemBlockDuplicated)}
      onRemove={handleChange(withItemBlockRemoved, true)}
      onReorder={(ids) => write(withItemBlocksOrdered(props, fields, ids))}
      parentType={own.type}
      parentId={own.sid}
    />
  )
}
