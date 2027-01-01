/** SOURCE OF TRUTH: the real-store-page canvas switches — WHAT: whether the Customize canvas is the real store page (every theme, imported or our own) (on by default) and whether its Inspector is on (a click selects) or off (links navigate) / WHY: the canvas (customize-layout) owns the state, the top bar draws the Inspector arrow and the ⋯ menu the page switch */
'use client'

import { createContext, useContext } from 'react'

type ThemeScriptsView = {
  on: boolean
  setOn: (on: boolean) => void
  inspector: boolean
  setInspector: (on: boolean) => void
}

/** Null while the page has no store-page canvas (a template with no page of its own): no switches. */
export const ThemeScriptsViewContext = createContext<ThemeScriptsView | null>(null)

export function useThemeScriptsView(): ThemeScriptsView | null {
  return useContext(ThemeScriptsViewContext)
}

/**
 * The switches as last set, kept across the editor's template switches: Puck (and the layout in
 * it) remounts on each, and following a link with the Inspector off must not turn it back on.
 * One editor per tab, so a module value is enough.
 */
export const lastScriptsView = { on: true, inspector: true }
