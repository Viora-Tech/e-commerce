'use client'

import type { NodeId } from '@commerce/editor-core'
import { type FieldShape, isFieldVisible } from '@/lib/own-editor/fields'
import { useEditor, useEditorValue } from '@/lib/own-editor/use-editor'
import OwnFieldControl from './own-field-control'

type OwnFieldProps = {
  nodeId: NodeId
  name: string
  field: FieldShape
}

/**
 * One setting of the selected node, bound to the editor. It reads only its own value (and the
 * one its `visibleIf` names), so typing here re-renders this field alone; each keystroke is
 * `editor.setSetting`, which joins one undo step per field until another block is picked.
 */
export default function OwnField({ nodeId, name, field }: OwnFieldProps) {
  // Hooks
  const editor = useEditor()
  const value = useEditorValue((_, e) => e.node(nodeId)?.props[name])
  const rule = field.visibleIf?.field
  const other = useEditorValue((_, e) => (rule ? e.node(nodeId)?.props[rule] : undefined))

  // Event handlers
  const handleChange = (next: unknown) => editor.setSetting(nodeId, name, next)

  // Early returns
  if (rule && !isFieldVisible(field, { [rule]: other })) return null

  // Render logic
  return (
    <OwnFieldControl
      field={field}
      value={value}
      onChange={handleChange}
      name={name}
      id={`own-field-${nodeId}-${name}`}
    />
  )
}
