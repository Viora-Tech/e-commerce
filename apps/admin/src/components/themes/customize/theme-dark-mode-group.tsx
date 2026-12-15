'use client'

import type { Theme } from '@commerce/core/theme'
import SwitchRow from '@/components/fields/switch-row'
import { customizeContent } from '@/data/customize'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import ChoiceField from '../choice-field'
import SettingRow from './setting-row'
import SettingsSegmented from './settings-segmented'

type ThemeDarkModeGroupProps = {
  theme: Theme
  mode: 'light' | 'dark'
  onChange: (next: Theme) => void
  /** The canvas's light/dark switch; left out, Preview mode is not shown. */
  onMode?: ((mode: 'light' | 'dark') => void) | undefined
}

const DARK_DEFAULTS = ['system', 'light', 'dark'] as const

/**
 * Theme settings › Dark mode (Figma "Editor sidebars · Shopify copy", frame 2): the switch that
 * lets shoppers pick light or dark, what a first visit shows, and which mode the canvas previews
 * (the Light / Dark switch that sat at the top of the panel).
 */
export default function ThemeDarkModeGroup({
  theme,
  mode,
  onChange,
  onMode,
}: ThemeDarkModeGroupProps) {
  // Hooks
  const copy = useCopy(customizeContent.themePanel)
  const themeCopy = useCopy(themesContent)

  // Render logic
  const on = theme.darkMode.enabled

  return (
    <>
      <SwitchRow
        label={themeCopy.colours.darkMode}
        description={themeCopy.colours.darkModeHelp}
        checked={on}
        onChange={(enabled) => onChange({ ...theme, darkMode: { ...theme.darkMode, enabled } })}
        weight="normal"
      />
      {on ? (
        <ChoiceField
          label={themeCopy.colours.darkDefault}
          value={theme.darkMode.default}
          options={DARK_DEFAULTS.map((value) => ({
            value,
            label: themeCopy.colours.darkDefaults[value],
          }))}
          onChange={(value) =>
            onChange({ ...theme, darkMode: { ...theme.darkMode, default: value } })
          }
        />
      ) : null}
      {on && onMode ? (
        <SettingRow label={copy.previewMode}>
          <SettingsSegmented
            label={copy.previewMode}
            hideLabel
            value={mode}
            options={[
              { value: 'light' as const, label: copy.schemes.light },
              { value: 'dark' as const, label: copy.schemes.dark },
            ]}
            onChange={onMode}
          />
        </SettingRow>
      ) : null}
    </>
  )
}
