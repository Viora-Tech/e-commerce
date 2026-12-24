'use client'

import { ScrollArea } from '@commerce/ui/shadcn/scroll-area'
import { ownEditorContent } from '@/data/own-editor'
import { useCopy } from '@/hooks/use-copy'
import { rowName } from '@/lib/own-editor/layers'
import { SubFieldContext } from '@/lib/own-editor/sub-field'
import { useEditorValue, useOwnConfig } from '@/lib/own-editor/use-editor'
import SectionIcon from '../customize/section-icon'
import OwnField from './own-field'
import OwnFieldControl from './own-field-control'

type OwnInspectorProps = {
  className?: string | undefined
}

/**
 * The right panel: the selected section or block's settings, from the ONE field list
 * (`lib/own-editor/fields.ts`), each drawn by the registry (`own-field-control`). Sub-fields of
 * lists and groups go through the same registry (`SubFieldContext`).
 */
export default function OwnInspector({ className }: OwnInspectorProps) {
  // Hooks
  const copy = useCopy(ownEditorContent.inspector)
  const config = useOwnConfig()
  const selected = useEditorValue((s) => s.selected)
  // Only the node's type and name (strings): typing re-renders the field alone, not this panel.
  const type = useEditorValue((s, e) => (s.selected ? (e.node(s.selected)?.type ?? null) : null))
  const name = useEditorValue((s, e) =>
    s.selected ? rowName(e.node(s.selected), config.labelOf) : '',
  )

  // Early returns
  if (!selected || !type) {
    return (
      <div className={className}>
        <p className="p-4 text-caption text-muted-foreground">{copy.empty}</p>
      </div>
    )
  }

  // Render logic
  const fields = config.fieldsOf(type)
  return (
    <SubFieldContext.Provider value={OwnFieldControl}>
      <ScrollArea className={className}>
        <div className="flex items-center gap-2 border-b px-4 py-3">
          <SectionIcon type={type} className="size-4 shrink-0 text-muted-foreground" />
          <h2 className="truncate text-sm font-semibold">{name}</h2>
        </div>
        <div className="flex flex-col gap-4 p-4">
          {fields.length === 0 ? (
            <p className="text-caption text-muted-foreground">{copy.noSettings}</p>
          ) : (
            fields.map((f) => (
              <OwnField key={f.key} nodeId={selected} name={f.key} field={f.field} />
            ))
          )}
        </div>
      </ScrollArea>
    </SubFieldContext.Provider>
  )
}
