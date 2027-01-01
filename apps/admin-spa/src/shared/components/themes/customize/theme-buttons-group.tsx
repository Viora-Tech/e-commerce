'use client'

import type { Theme } from '@commerce/core/theme'
import SwitchRow from '@/components/fields/switch-row'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import SettingRow from './setting-row'
import SettingsSegmented from './settings-segmented'
import SliderField from './slider-field'

type ThemeButtonsGroupProps = {
  theme: Theme
  onChange: (next: Theme) => void
}

/**
 * Theme settings › Buttons (Figma "Editor sidebars · Shopify copy", frame 4): Filled or Outline,
 * the corner radius as a slider with its px, and capital letters as a switch with its help.
 */
export default function ThemeButtonsGroup({ theme, onChange }: ThemeButtonsGroupProps) {
  // Hooks
  const copy = useCopy(customizeContent.themePanel)

  // Helpers
  const setButtons = (patch: Partial<Theme['buttons']>) =>
    onChange({ ...theme, buttons: { ...theme.buttons, ...patch } })

  // Render logic
  return (
    <>
      <SettingRow label={copy.buttonStyleShort}>
        <SettingsSegmented
          label={copy.buttonStyle}
          hideLabel
          value={theme.buttons.style}
          options={[
            { value: 'solid' as const, label: copy.styles.solid },
            { value: 'outline' as const, label: copy.styles.outline },
          ]}
          onChange={(style) => setButtons({ style })}
        />
      </SettingRow>
      <SliderField
        label={copy.cornerRadius}
        value={theme.shape.buttonRadius}
        min={0}
        max={40}
        step={1}
        unit="px"
        onChange={(buttonRadius) => onChange({ ...theme, shape: { ...theme.shape, buttonRadius } })}
      />
      <SwitchRow
        label={copy.capitals}
        description={copy.capitalsHelp}
        checked={theme.buttons.uppercase}
        onChange={(uppercase) => setButtons({ uppercase })}
        weight="normal"
      />
    </>
  )
}
