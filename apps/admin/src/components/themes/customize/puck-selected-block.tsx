'use client'

import type { ReactNode } from 'react'
import { useCustomizePuck } from '@/lib/customize-puck'
import { SelectedBlockContext } from '@/lib/selected-block'

type PuckSelectedBlockProps = {
  children: ReactNode
}

/** The Puck editor's selected block id for the fields that need it (`lib/selected-block.ts`). */
export default function PuckSelectedBlock({ children }: PuckSelectedBlockProps) {
  // Hooks
  const id = useCustomizePuck((s) => {
    const selected = s.selectedItem?.props?.id
    return typeof selected === 'string' ? selected : null
  })

  // Render logic
  return <SelectedBlockContext.Provider value={id}>{children}</SelectedBlockContext.Provider>
}
