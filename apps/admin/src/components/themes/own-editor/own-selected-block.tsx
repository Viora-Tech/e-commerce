'use client'

import type { ReactNode } from 'react'
import { ownSelectedBlockApi, selectedStored } from '@/lib/own-editor/selected-api'
import { useEditor, useEditorValue, useOwnConfig } from '@/lib/own-editor/use-editor'
import { SelectedBlockApiContext, SelectedBlockContext } from '@/lib/selected-block'

type OwnSelectedBlockProps = {
  children: ReactNode
}

/**
 * The own editor's selected block (saved id and panel API) for the shared panels and fields
 * (`lib/selected-block.ts`). It re-renders after a change of the document; the field elements
 * inside come from `OwnInspector` unchanged, so React skips them.
 */
export default function OwnSelectedBlock({ children }: OwnSelectedBlockProps) {
  // Hooks
  const editor = useEditor()
  const config = useOwnConfig()
  const selectedId = useEditorValue((s) => s.selected)
  // The selected block as saved: a new object only after a change of the document.
  const selected = useEditorValue((s, e) => selectedStored(e, s.selected))

  // Render logic
  const api = ownSelectedBlockApi(editor, config.components, selectedId, selected)
  const savedId = selectedId ? (editor.node(selectedId)?.sid ?? null) : null
  return (
    <SelectedBlockContext.Provider value={savedId}>
      <SelectedBlockApiContext.Provider value={api}>{children}</SelectedBlockApiContext.Provider>
    </SelectedBlockContext.Provider>
  )
}
