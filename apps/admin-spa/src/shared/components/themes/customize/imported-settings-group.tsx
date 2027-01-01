'use client'

import { settingDefaults, type ThemeSettingsGroup } from '@commerce/core/theme-import'
import ImportedColourSchemes from './imported-colour-schemes'
import ImportedSettingField from './imported-setting-field'

type ImportedSettingsGroupProps = {
  group: ThemeSettingsGroup
  /** Every Theme settings value, by setting id. */
  values: Record<string, unknown>
  locale: Record<string, unknown>
  colorSchemes: string[]
  onChange: (values: Record<string, unknown>) => void
}

/**
 * The settings of one group of an imported theme's Theme settings, shown when its folded row
 * opens (as our own Theme settings' groups): each setting with its plain label; a setting the
 * theme never saved shows its default.
 */
export default function ImportedSettingsGroup({
  group,
  values,
  locale,
  colorSchemes,
  onChange,
}: ImportedSettingsGroupProps) {
  // Event handlers
  const handleSet = (id: string, next: unknown) => onChange({ ...values, [id]: next })

  // Render logic
  const current = { ...settingDefaults(group.settings), ...values }

  return (
    <div className="flex flex-col gap-4">
      {group.settings.map((s, i) => {
        const key = s.id ?? `${s.type}-${i}`
        if (s.type === 'color_scheme_group' && s.id) {
          const id = s.id
          return (
            <ImportedColourSchemes
              key={key}
              setting={s}
              value={current[id]}
              locale={locale}
              onChange={(next) => handleSet(id, next)}
            />
          )
        }
        return (
          <ImportedSettingField
            key={key}
            setting={s}
            value={s.id ? current[s.id] : undefined}
            locale={locale}
            colorSchemes={colorSchemes}
            onChange={(next) => s.id && handleSet(s.id, next)}
          />
        )
      })}
    </div>
  )
}
