'use client'

import type { Theme } from '@commerce/core/theme'
import type { useImportedThemeSettings } from '@/lib/use-imported-theme-settings'
import type { LiquidEditorInfo } from '@/lib/use-liquid-theme'
import ImportedThemeSettings from './imported-theme-settings'
import ThemePanel from './theme-panel'

type EditorSettingsPanelProps = {
  themeId: string
  /** An imported theme's schemas; null for ours. */
  info: LiquidEditorInfo | null | undefined
  imported: ReturnType<typeof useImportedThemeSettings>
  settings: Theme
  mode: 'light' | 'dark'
  onChange: (next: Theme) => void
  onMode: (mode: 'light' | 'dark') => void
}

/** Theme settings: ours, or the imported theme's own (`settings_schema.json`). */
export default function EditorSettingsPanel({
  themeId,
  info,
  imported,
  settings,
  mode,
  onChange,
  onMode,
}: EditorSettingsPanelProps) {
  // Early returns
  if (info) {
    return (
      <ImportedThemeSettings
        themeId={themeId}
        info={info}
        values={imported.values}
        onChange={imported.onChange}
      />
    )
  }

  return <ThemePanel theme={settings} mode={mode} onChange={onChange} onMode={onMode} />
}
