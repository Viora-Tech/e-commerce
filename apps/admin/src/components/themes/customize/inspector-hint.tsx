'use client'

import { themeEditorAppsContent } from '@/data/theme-editor-apps'
import { useCopy } from '@/hooks/use-copy'

/** The pill over the canvas while the Inspector is off: clicks work as on the store. */
export default function InspectorHint() {
  // Hooks
  const copy = useCopy(themeEditorAppsContent)

  // Render logic
  return (
    <p
      role="status"
      className="pointer-events-none absolute bottom-6 left-1/2 -translate-x-1/2 rounded-full bg-popover px-4 py-2 text-caption text-popover-foreground shadow-popover"
    >
      {copy.inspectorHint}
    </p>
  )
}
