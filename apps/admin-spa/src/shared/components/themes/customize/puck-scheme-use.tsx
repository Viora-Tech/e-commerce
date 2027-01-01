'use client'

import type { ReactNode } from 'react'
import { useCustomizePuck } from '@/lib/customize-puck'
import { jsonUsesScheme, PageSchemeUseContext } from '@/lib/page-scheme-use'

type PuckSchemeUseProps = {
  children: ReactNode
}

/** The Puck editor's answer to "does this page use the scheme?" (`lib/page-scheme-use.ts`). */
export default function PuckSchemeUse({ children }: PuckSchemeUseProps) {
  // Hooks
  const data = useCustomizePuck((s) => s.appState.data)

  // Render logic
  const uses = (schemeId: string) => jsonUsesScheme(JSON.stringify(data), schemeId)
  return <PageSchemeUseContext.Provider value={uses}>{children}</PageSchemeUseContext.Provider>
}
