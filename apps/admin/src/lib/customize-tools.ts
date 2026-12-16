/** SOURCE OF TRUTH: the theme editor's tools around the canvas — WHAT: which of Version history (side panel, Figma 1234:479), a version previewed on the canvas, the command bar (Figma 1235:163) and the shortcuts dialog are open, shared by the layout (which draws them) and the top bar (which opens them) / WHY: the top bar is built by the editor but drawn inside the layout, so it reaches these through context, like `PanelOpenerContext` */
'use client'

import type { VersionChanges } from '@commerce/core/theme'
import { createContext, useContext } from 'react'

/** One saved or published version, as Version history lists it. */
export type VersionBatch = {
  batchId: string
  reason: 'publish' | 'save'
  createdAt: Date | string
  createdBy: string | null
  changes: VersionChanges
}

export type EditorTools = {
  versionsOpen: boolean
  setVersionsOpen: (open: boolean) => void
  /** The version on the canvas (read only), or null for the draft being edited. */
  previewing: VersionBatch | null
  setPreviewing: (batch: VersionBatch | null) => void
  commandOpen: boolean
  setCommandOpen: (open: boolean) => void
  openShortcuts: () => void
  /** The "What's new" dialog (the ⋯ menu, Ctrl K). */
  openWhatsNew: () => void
  /** The three first-visit tips again (frame 77). */
  showTips: () => void
}

const NONE: EditorTools = {
  versionsOpen: false,
  setVersionsOpen: () => undefined,
  previewing: null,
  setPreviewing: () => undefined,
  commandOpen: false,
  setCommandOpen: () => undefined,
  openShortcuts: () => undefined,
  openWhatsNew: () => undefined,
  showTips: () => undefined,
}

export const EditorToolsContext = createContext<EditorTools>(NONE)

export function useEditorTools(): EditorTools {
  return useContext(EditorToolsContext)
}

/** How many section names a summary line names before "and N more". */
const NAMED = 2

type SummaryCopy = {
  edited: (names: string) => string
  added: (names: string) => string
  removed: (names: string) => string
  more: (n: number) => string
  none: string
}

/**
 * A version's short line, Framer style: "Edited Category panels, added Image with text".
 * `nameOf` gives a section type the name Layers shows.
 */
export function versionSummary(
  changes: VersionChanges,
  nameOf: (type: string) => string,
  copy: SummaryCopy,
): string {
  const names = (types: string[]) => {
    const shown = types.slice(0, NAMED).map(nameOf).join(', ')
    return types.length > NAMED ? `${shown} ${copy.more(types.length - NAMED)}` : shown
  }
  const parts = [
    changes.edited.length ? copy.edited(names(changes.edited)) : null,
    changes.added.length ? copy.added(names(changes.added)) : null,
    changes.removed.length ? copy.removed(names(changes.removed)) : null,
  ].filter((p): p is string => p !== null)
  if (!parts.length) return copy.none
  const line = parts.join(', ')
  return line.charAt(0).toUpperCase() + line.slice(1)
}
