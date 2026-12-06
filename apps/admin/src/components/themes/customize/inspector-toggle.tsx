'use client'

import { Cursor } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { themeEditorAppsContent } from '@/data/theme-editor-apps'
import { useCopy } from '@/hooks/use-copy'
import { useThemeScriptsView } from '@/lib/theme-scripts-view'

type InspectorToggleProps = {
  /** The top bar's icon button look. */
  className: string
}

/**
 * The top bar's arrow (Figma 1229:163 on, 1230:163 off), Shopify's Inspector: on, a click on the
 * store page selects its section; off, links work like on the store and the editor follows the
 * page. Only drawn while the canvas is the real store page.
 */
export default function InspectorToggle({ className }: InspectorToggleProps) {
  // Hooks
  const copy = useCopy(themeEditorAppsContent)
  const view = useThemeScriptsView()

  // Early returns
  if (!view?.on) return null

  // Render logic
  return (
    <button
      type="button"
      onClick={() => view.setInspector(!view.inspector)}
      aria-pressed={view.inspector}
      aria-label={copy.inspector}
      title={view.inspector ? copy.inspectorOn : copy.inspectorOff}
      className={cn(className, view.inspector && 'bg-muted text-foreground')}
    >
      <Cursor aria-hidden weight="regular" />
    </button>
  )
}
