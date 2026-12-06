/** SOURCE OF TRUTH: the real-store-page canvas switches — WHAT: whether the Customize canvas is the imported theme's real store page (on by default) and whether its Inspector is on (a click selects) or off (links navigate) / WHY: the canvas (customize-layout) owns the state, the top bar draws the Inspector arrow and the ⋯ menu the page switch */
'use client'

import { createContext, useContext } from 'react'

type ThemeScriptsView = {
  on: boolean
  setOn: (on: boolean) => void
  inspector: boolean
  setInspector: (on: boolean) => void
}

/** Null when the theme has no store-page canvas (our own themes): the switches are not drawn. */
export const ThemeScriptsViewContext = createContext<ThemeScriptsView | null>(null)

export function useThemeScriptsView(): ThemeScriptsView | null {
  return useContext(ThemeScriptsViewContext)
}
