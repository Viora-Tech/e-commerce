'use client'

import type { Theme } from '@commerce/core/theme'
import { useEffect, useRef } from 'react'
import { useCustomizePuck } from '@/lib/customize-puck'
import { sameSettings, settingsInStep, themeSettingsOf } from '@/lib/theme-settings-history'

type ThemeSettingsHistoryProps = {
  settings: Theme
  /** Undo or redo reached a step with other settings: show those. */
  onRestore: (settings: Theme) => void
}

/**
 * Puts Theme settings edits (Colours, Blocks style, Typography …) into Puck's undo history, so
 * the top bar's undo and redo and Cmd/Ctrl+Z step back through them in order with page edits.
 * Renders nothing; lives inside `<Puck>`.
 */
export default function ThemeSettingsHistory({ settings, onRestore }: ThemeSettingsHistoryProps) {
  // Hooks
  const dispatch = useCustomizePuck((s) => s.dispatch)
  const inStep = useCustomizePuck((s) => themeSettingsOf(s.appState.ui))
  const opened = useRef(settings)
  /** The settings the editor and the history last agreed on. */
  const shown = useRef(settings)

  // Undo or redo moved to a step: the editor shows its settings.
  useEffect(() => {
    const target = settingsInStep(inStep, opened.current)
    if (sameSettings(target, shown.current)) return
    shown.current = target
    onRestore(target)
  }, [inStep, onRestore])

  // A settings edit: a new history step carrying it.
  useEffect(() => {
    if (sameSettings(settings, shown.current)) return
    shown.current = settings
    dispatch({
      type: 'setUi',
      ui: { themeSettings: settings } as Record<string, unknown>,
      recordHistory: true,
    })
  }, [settings, dispatch])

  return null
}
