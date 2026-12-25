'use client'

/**
 * SOURCE OF TRUTH: the block selected in the theme editor, for the settings panel and the fields
 * that act on it. WHAT each editor provides: its saved id (`SelectedBlockContext`, for fields that
 * act on the canvas: play an entrance, scope custom CSS) and the panel API
 * (`SelectedBlockApiContext`: read the block, patch it or a block inside it, open, add, reorder;
 * and two page-wide edits the AI panel makes).
 * The Puck editor fills both from its store (`puck-selected-block.tsx`), the own editor from
 * `@commerce/editor-core` (`own-selected-block.tsx`). WHY: the short block panels and the
 * inspector layout are shared by both editors.
 */
import type { TemplateSection } from '@commerce/core/theme'
import { createContext, useContext } from 'react'
import type { CustomizeDoc } from './customize-doc'

export const SelectedBlockContext = createContext<string | null>(null)

export function useSelectedBlockId(): string | null {
  return useContext(SelectedBlockContext)
}

/** What the panels read of a block type's config. */
export type ComponentInfo = {
  label?: string | undefined
  fields?: Record<string, unknown> | undefined
  defaultProps?: Record<string, unknown> | undefined
}

export type SelectedBlockApi = {
  selected: TemplateSection | null
  /** The selected block's settings, its nested blocks included (slots as saved lists). */
  props: Record<string, unknown>
  /** The whole open page (header, page, footer), as the Puck editor holds it. */
  readonly data: CustomizeDoc
  components: Record<string, ComponentInfo | undefined>
  /** Change the open block's settings; `undefined` takes one away. */
  patch: (values: Record<string, unknown>) => void
  /** Put `block` (the open block changed, nested blocks too) in its place: one undo step. */
  replaceSelected: (block: TemplateSection) => void
  /** Change a block inside the open one, by saved id. */
  patchBlock: (id: string, values: Record<string, unknown>) => void
  /** Load what a block shows again (products, reviews, the tabs' names) after a change to it. */
  reload: (id: string) => void
  /** Open a block's own settings and show it on the canvas. */
  openBlock: (id: string) => void
  /** Put a copy of `block` at index `count` of a container's blocks and open it. */
  addCopy: (containerId: string, block: TemplateSection, count: number) => void
  /** A drag in a panel's list: the same order in the container, this panel still open. */
  reorder: (containerId: string, before: string[], after: string[]) => void
  /** Nothing selected any more (a list item's panel closed). */
  deselect: () => void
  /** The whole page changed at once (an AI edit): one undo step. */
  setDoc: (change: (doc: CustomizeDoc) => CustomizeDoc) => void
  /** A new page section after the selected one (in the page body), else at the end; opened. */
  addSection: (block: TemplateSection) => void
}

export const SelectedBlockApiContext = createContext<SelectedBlockApi | null>(null)

/** The selected block and its edits, from whichever editor is open. */
export function useSelectedBlock(): SelectedBlockApi {
  const api = useContext(SelectedBlockApiContext)
  if (!api) throw new Error('useSelectedBlock outside a theme editor')
  return api
}
