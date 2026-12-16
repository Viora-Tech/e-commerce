'use client'

import type { DesignModeMessage } from '@commerce/core/theme-design-mode'
import { type RefObject, useEffect, useRef } from 'react'
import { usePreviewMode, useThemePreview } from './customize-theme-context'

/**
 * WHAT: The toolbar's Light or Dark on an imported theme's own page in the Customize frame.
 * WHY: That page picks its mode with the theme's script, from the choice saved in this browser, so
 *      a theme that starts dark opened light for anyone who once chose light in the shop, and the
 *      toolbar's switch did nothing. Our own themes get the mode with `theme-preview:apply`.
 *
 * Said only when the theme has a mode of its own to start in, or the merchant picks one: a theme
 * left on "system" keeps what its script does.
 */
export function useImportedFrameMode(
  frame: RefObject<HTMLIFrameElement | null>,
  origin: string,
  /** Off for our own themes. */
  on: boolean,
  /** Goes up each time a page in the frame is ready. */
  ready: number,
): void {
  // Hooks
  const mode = usePreviewMode()
  const start = useThemePreview()?.darkMode.default
  const opened = useRef<'light' | 'dark' | null>(mode)

  useEffect(() => {
    if (!on || !ready || !start) return
    if (start === 'system' && mode === opened.current) return
    opened.current = null
    const message: DesignModeMessage = { type: 'theme-design:mode', mode }
    frame.current?.contentWindow?.postMessage(message, origin)
  }, [frame, origin, on, ready, start, mode])
}
