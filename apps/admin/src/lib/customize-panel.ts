/** SOURCE OF TRUTH: which view the Customize left panel shows — WHAT: the panel names (the rail's buttons plus App embeds and Audit, which open from the top bar's ⋯ menu) and the opener the layout hands down / WHY: the top bar is drawn inside the layout but built by the editor, so its ⋯ menu reaches the panel through context instead of threading a callback through the editor */
'use client'

import { createContext, useContext } from 'react'

/** Every view of the left panel. App embeds and Audit have no rail button (Figma 682:82056). */
export type RailPanel =
  | 'sections'
  | 'add'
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
