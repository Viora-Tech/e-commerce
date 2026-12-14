'use client'

import { useCustomizePuck } from '@/lib/customize-puck'
import EmptyTemplate from './empty-template'

/**
 * The empty-template box on the canvas, between header and footer (frame 36), while editing a
 * template with no sections. Previewing shows the page as the store would: nothing there.
 */
export default function CanvasEmptyTemplate() {
  // Hooks
  const empty = useCustomizePuck(
    (s) => s.appState.data.content.length === 0 && s.appState.ui.previewMode === 'edit',
  )

  // Render logic
  if (!empty) return null
  return (
    <div className="px-6">
      <EmptyTemplate canvas />
    </div>
  )
}
