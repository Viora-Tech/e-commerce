'use client'

import { designModeUrl } from '@commerce/core/theme-design-mode'
import { useEffect, useRef, useState } from 'react'
import { themeEditorAppsContent } from '@/data/theme-editor-apps'
import { useCopy } from '@/hooks/use-copy'
import { samePage } from '@/lib/storefront-route'
import { useThemeScriptsFrame } from '@/lib/use-theme-scripts-frame'

type ThemeScriptsFrameProps = {
  /** The storefront's origin: the only one messages go to and are taken from. */
  origin: string
  /** The draft theme's signed preview token. */
  token: string
  /** The page the editor wants on the canvas; null while its product (or page) is not known. */
  path: string | null
  /** Inspector on: clicks select sections. Off: links navigate like on the store. */
  inspector: boolean
  /** The frame is on another page than asked (a link followed inside it): the editor follows. */
  onNavigate: (path: string) => void
}

/**
 * The canvas for every theme (imported, and our own since batch F): the real store page on the store's own address, in a frame,
 * with the draft theme and its own scripts running (Shopify's way). The editor's sections, unsaved
 * settings, selection and Inspector go to it over postMessage; it re-renders what changed and
 * draws the hover and selection marks (`apps/storefront/src/lib/liquid-design-mode.ts`). The frame
 * only reloads when the editor asks for another page than the one it is on, so following a link
 * inside it and the editor catching up never loads the page twice.
 */
export default function ThemeScriptsFrame({
  origin,
  token,
  path,
  inspector,
  onNavigate,
}: ThemeScriptsFrameProps) {
  // Hooks
  const copy = useCopy(themeEditorAppsContent)
  const frame = useRef<HTMLIFrameElement>(null)
  const [src, setSrc] = useState(() => (path ? designModeUrl(origin, token, path) : null))
  // The page the frame is on (or loading), as it last said or as last asked.
  const on = useRef(path)
  useThemeScriptsFrame(frame, origin, {
    inspector,
    onPage: (page) => {
      const moved = on.current === null || !samePage(page, on.current)
      on.current = page
      if (moved) onNavigate(page)
    },
  })
  useEffect(() => {
    if (!path || (on.current && samePage(path, on.current) && src)) return
    on.current = path
    setSrc(designModeUrl(origin, token, path))
  }, [path, origin, token, src])

  // Render logic
  if (!src) return <div className="absolute inset-0 bg-card" />
  return (
    <iframe
      ref={frame}
      src={src}
      title={copy.scriptsFrame}
      className="absolute inset-0 size-full border-0 bg-card"
    />
  )
}
