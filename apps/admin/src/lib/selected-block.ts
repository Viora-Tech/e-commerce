'use client'

/**
 * SOURCE OF TRUTH: the saved id of the block selected in the theme editor, for fields that act on
 * the canvas (play an entrance, scope custom CSS). WHAT each editor provides it
 * (`SelectedBlockContext`): the Puck editor from its store (`puck-selected-block.tsx`), the own
 * editor from `@commerce/editor-core`. Null: nothing selected.
 */
import { createContext, useContext } from 'react'

export const SelectedBlockContext = createContext<string | null>(null)

export function useSelectedBlockId(): string | null {
  return useContext(SelectedBlockContext)
}
