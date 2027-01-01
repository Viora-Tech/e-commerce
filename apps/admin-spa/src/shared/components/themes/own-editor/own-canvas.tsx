'use client'

import type { Theme } from '@commerce/core/theme'
import { designModeUrl } from '@commerce/core/theme-design-mode'
import type { NodeId } from '@commerce/editor-core'
import { cn } from '@commerce/ui/lib/utils'
import { useEffect, useRef } from 'react'
import { themeEditorAppsContent } from '@/data/theme-editor-apps'
import { useCopy } from '@/hooks/use-copy'
import { wireOwnCanvas } from '@/lib/own-editor/canvas'
import { useEditor, useOwnConfig } from '@/lib/own-editor/use-editor'

type OwnCanvasProps = {
  origin: string
  /** The draft theme's signed preview token. */
  token: string
  /** The store page to show (the open template's page). */
  path: string
  /** The open template's name, for sections of the page part. */
  template: string
  device: 'desktop' | 'mobile'
  /** Theme settings painted live before they are saved. */
  theme: { settings: Theme; mode: 'light' | 'dark' }
  /** The page's "+" between sections: add after (or before) that section, or at the page's end. */
  onAdd?: ((section: NodeId | null, before: boolean) => void) | undefined
  /** The canvas toolbar's "Ask for changes". */
  onAsk?: ((node: NodeId) => void) | undefined
}

/**
 * The canvas: the real store page in design mode, in a frame (as in the Puck editor). It is
 * wired to the editor once (`wireOwnCanvas`); a page change reloads only the frame.
 */
export default function OwnCanvas({
  origin,
  token,
  path,
  template,
  device,
  theme,
  onAdd,
  onAsk,
}: OwnCanvasProps) {
  // Hooks
  const copy = useCopy(themeEditorAppsContent)
  const editor = useEditor()
  const config = useOwnConfig()
  const frame = useRef<HTMLIFrameElement>(null)
  const latest = useRef({ template, theme, onAdd, onAsk })
  const wired = useRef<ReturnType<typeof wireOwnCanvas> | null>(null)
  useEffect(() => {
    latest.current = { template, theme, onAdd, onAsk }
  })
  useEffect(() => {
    const wiring = wireOwnCanvas(editor, {
      frame: () => frame.current,
      origin,
      template: () => latest.current.template,
      labelOf: config.labelOf,
      fieldsOf: config.puckFieldsOf,
      theme: () => latest.current.theme,
      onAdd: (section, before) => latest.current.onAdd?.(section, before),
      onAsk: (node) => latest.current.onAsk?.(node),
      onTiming: (kind, ms) => console.info(`[own-editor] canvas ${kind} ${Math.round(ms)} ms`),
    })
    wired.current = wiring
    return () => {
      wiring.destroy()
      wired.current = null
    }
  }, [editor, config, origin])
  // Theme settings edited: repaint the page with them (nothing is saved yet).
  useEffect(() => {
    if (theme) wired.current?.paintTheme()
  }, [theme])

  // Render logic
  return (
    <div className="relative flex min-h-0 flex-1 justify-center overflow-hidden bg-muted/40 p-2">
      <div
        className={cn(
          'relative h-full overflow-hidden rounded-lg bg-card shadow-sm',
          device === 'mobile' ? 'w-[24.375rem]' : 'w-full',
        )}
      >
        <iframe
          ref={frame}
          src={designModeUrl(origin, token, path)}
          title={copy.scriptsFrame}
          className="absolute inset-0 size-full border-0 bg-card"
        />
      </div>
    </div>
  )
}
