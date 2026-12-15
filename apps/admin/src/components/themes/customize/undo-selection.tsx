'use client'

import { useEffect } from 'react'
import { onKeepSelection } from '@/lib/customize-canvas-events'
import { useCustomizePuck } from '@/lib/customize-puck'

/**
 * Keeps what is selected selected through an undo or redo (`keepSelection` finds it on the page
 * the step brought back). Renders nothing; lives inside `<Puck>`.
 */
export default function UndoSelection() {
  // Hooks
  const dispatch = useCustomizePuck((s) => s.dispatch)

  useEffect(
    () => onKeepSelection((itemSelector) => dispatch({ type: 'setUi', ui: { itemSelector } })),
    [dispatch],
  )

  return null
}
