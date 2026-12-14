/** SOURCE OF TRUTH: which view the Customize left panel shows — WHAT: the panel names (the rail's buttons, App embeds among them, plus Audit, which opens from the top bar's ⋯ menu) and the opener the layout hands down / WHY: the top bar is drawn inside the layout but built by the editor, so its ⋯ menu reaches the panel through context instead of threading a callback through the editor */
'use client'

import { createContext, type ReactNode, useContext } from 'react'

/**
 * Every view of the left panel. The rail has Sections, Theme settings and App embeds; AI opens
 * from the top bar's AI button, Page settings and Audit from the ⋯ menu.
 */
export type RailPanel = 'sections' | 'ai' | 'theme' | 'settings' | 'apps' | 'audit'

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

/**
 * The colour scheme open in the right panel (Figma "Editor sidebars · Shopify copy", frame 6):
 * a scheme tile in Theme settings, or a section's "Edit scheme", opens it there. The layout owns
 * which one and the right panel's `slot`; Theme settings draws the editor into the slot, since it
 * holds the theme.
 */
export type SchemeEdit = {
  editing: string | null
  open: (id: string) => void
  close: () => void
  /** The right panel's box while a scheme is open there. */
  slot: HTMLElement | null
}

export const SchemeEditContext = createContext<SchemeEdit>({
  editing: null,
  open: () => {},
  close: () => {},
  slot: null,
})

export function useSchemeEdit(): SchemeEdit {
  return useContext(SchemeEditContext)
}
