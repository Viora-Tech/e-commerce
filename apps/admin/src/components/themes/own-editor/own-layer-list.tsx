'use client'

import type { NodeId } from '@commerce/editor-core'
import { SortableList } from '@commerce/ui/sortable'
import { ownEditorContent } from '@/data/own-editor'
import { useCopy } from '@/hooks/use-copy'
import { movedInList, rowName } from '@/lib/own-editor/layers'
import { useChildren, useEditor, useOwnConfig } from '@/lib/own-editor/use-editor'
import OwnLayerRow from './own-layer-row'

type OwnLayerListProps = {
  parent: NodeId
  slot: string
  depth: number
}

/**
 * One slot's rows (a group's sections, a section's blocks), reordered by dragging the grip:
 * the drop becomes one `editor.move`, so it is one undo step and the canvas reorders in place.
 */
export default function OwnLayerList({ parent, slot, depth }: OwnLayerListProps) {
  // Hooks
  const editor = useEditor()
  const config = useOwnConfig()
  const copy = useCopy(ownEditorContent.layers)
  const ids = useChildren(parent, slot)

  // Helpers
  const titleOf = (id: string) => rowName(editor.node(id), config.labelOf)

  // Event handlers
  const handleReorder = (items: { id: string }[]) => {
    const move = movedInList(
      ids,
      items.map((i) => i.id),
    )
    if (move) editor.move(move.id, parent, slot, move.index)
  }

  // Early returns
  if (ids.length === 0) return null

  // Render logic
  return (
    <SortableList
      items={ids.map((id) => ({ id }))}
      onReorder={handleReorder}
      getTitle={(item) => titleOf(item.id)}
      labels={copy.drag}
      className="flex flex-col gap-0.5"
      renderItem={(item, { handle, isDragging }) => (
        <OwnLayerRow id={item.id} depth={depth} handle={handle} dragging={isDragging} />
      )}
    />
  )
}
