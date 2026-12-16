'use client'

import type { Theme } from '@commerce/core/theme'
import RealUndoSteps from './real-undo-steps'
import SectionRemovedToast from './section-removed-toast'
import ThemeSettingsHistory from './theme-settings-history'
import UndoSelection from './undo-selection'

type EditorHistoryProps = {
  settings: Theme
  onRestore: (settings: Theme) => void
}

/** Everything that follows Puck's undo history. Draws nothing; lives inside `<Puck>`. */
export default function EditorHistory({ settings, onRestore }: EditorHistoryProps) {
  return (
    <>
      <RealUndoSteps />
      <ThemeSettingsHistory settings={settings} onRestore={onRestore} />
      <SectionRemovedToast />
      <UndoSelection />
    </>
  )
}
