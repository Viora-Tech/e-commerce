/** SOURCE OF TRUTH: which view the Customize left panel shows — WHAT: the panel names (the rail's buttons, App embeds among them, plus Audit, which opens from the top bar's ⋯ menu) and the opener the layout hands down / WHY: the top bar is drawn inside the layout but built by the editor, so its ⋯ menu reaches the panel through context instead of threading a callback through the editor */
'use client'

import { createContext, type ReactNode, useContext } from 'react'

/** Every view of the left panel. Audit has no rail button (Figma 1234:163). */
export type RailPanel =
  | 'sections'
  | 'ai'
  | 'pages'
  | 'media'
  | 'theme'
  | 'settings'
  | 'help'
  | 'apps'
  | 'audit'

/** Opens a left-panel view, showing the panel if it was hidden. */
export const PanelOpenerContext = createContext<(panel: RailPanel) => void>(() => undefined)

export function usePanelOpener(): (panel: RailPanel) => void {
  return useContext(PanelOpenerContext)
}

/**
 * The panel switcher (`CustomizeRail`), drawn by the layout, which owns the open panel, and shown
 * in the top bar's left side, which the editor builds (Shopify's switcher sits in its top bar).
 */
export const PanelSwitcherContext = createContext<ReactNode>(null)

export function usePanelSwitcher(): ReactNode {
  return useContext(PanelSwitcherContext)
}
