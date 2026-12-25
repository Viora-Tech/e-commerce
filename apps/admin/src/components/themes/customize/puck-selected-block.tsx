'use client'

import type { ReactNode } from 'react'
import { useCustomizePuck } from '@/lib/customize-puck'
import { usePuckSelectedBlock } from '@/lib/puck-selected-block-api'
import { SelectedBlockApiContext, SelectedBlockContext } from '@/lib/selected-block'

type PuckSelectedBlockProps = {
  children: ReactNode
}

/** The Puck editor's selected block (id and panel API) for the shared fields (`lib/selected-block.ts`). */
export default function PuckSelectedBlock({ children }: PuckSelectedBlockProps) {
  // Hooks
  const id = useCustomizePuck((s) => {
    const selected = s.selectedItem?.props?.id
    return typeof selected === 'string' ? selected : null
  })
  const api = usePuckSelectedBlock()

  // Render logic
  return (
    <SelectedBlockContext.Provider value={id}>
      <SelectedBlockApiContext.Provider value={api}>{children}</SelectedBlockApiContext.Provider>
    </SelectedBlockContext.Provider>
  )
}
