'use client'

/**
 * SOURCE OF TRUTH: "does a section on the open page use this colour scheme?" for the theme
 * panel's scheme editor (frame 34: Delete only while none does). WHAT each editor provides how
 * to tell (`PageSchemeUseContext`): the Puck editor from its store (`puck-scheme-use.tsx`), the
 * own editor from `@commerce/editor-core`. None provided: no section counts as using it.
 */
import { createContext, useContext } from 'react'

export const PageSchemeUseContext = createContext<((schemeId: string) => boolean) | null>(null)

/** Sections keep their scheme as `style.colorScheme`: whether the open page's tree names it. */
export function usePageUsesScheme(schemeId: string): boolean {
  const uses = useContext(PageSchemeUseContext)
  return uses ? uses(schemeId) : false
}

/** The test both editors run on the page's saved JSON. */
export const jsonUsesScheme = (json: string, schemeId: string) =>
  json.includes(`"colorScheme":"${schemeId}"`)
