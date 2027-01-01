'use client'

/**
 * SOURCE OF TRUTH: the own editor's autosave. WHAT after edits settle (`SETTLE_MS`, off the
 * keystroke path) the editor's JSON goes to `use-template-drafts` (debounced draft writes, only
 * rows whose content changed) and the unsaved count is worked out against what was last saved,
 * by content, as the Puck editor does (an undo back to it is not a change).
 */
import type { TemplateData } from '@commerce/core/theme'
import type { Editor } from '@commerce/editor-core'
import { useEffect, useRef } from 'react'
import type { useTemplateDrafts } from '../use-template-drafts'
import { draftParts, type PageRef } from './load'

const SETTLE_MS = 150

type Drafts = ReturnType<typeof useTemplateDrafts>

export function useOwnAutosave(
  editor: Editor | null,
  ref: PageRef,
  drafts: Drafts,
  onChanges: (unsaved: number) => void,
): void {
  const latest = useRef({ ref, drafts, onChanges })
  useEffect(() => {
    latest.current = { ref, drafts, onChanges }
  })
  useEffect(() => {
    if (!editor) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const run = () => {
      timer = null
      const { ref: page, drafts: d, onChanges: report } = latest.current
      const parts = draftParts(page, editor.save() as Record<string, TemplateData>)
      const { stored, unsaved } = d.compare(parts as never)
      report(unsaved)
      if (stored || d.pending()) d.schedule(parts as never)
    }
    const off = editor.onChange(() => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(run, SETTLE_MS)
    })
    return () => {
      off()
      // An edit still settling is written now, not lost.
      if (timer) {
        clearTimeout(timer)
        run()
      }
    }
  }, [editor])
}
