'use client'

import type { Field } from '@puckeditor/core'
import type { FieldLike } from '@/lib/customize-field-shape'
import FoldedGroup from './folded-group'
import SettingsGroupBody from './settings-group-body'

type SectionSettingsGroupsProps = {
  field: FieldLike
  value: Record<string, unknown>
  onChange: (value: unknown) => void
}

type GroupField = { label?: string; objectFields?: Record<string, Field> }

/**
 * The Layout / Spacing / Style / Advanced settings every section shares (and a custom block's
 * Size / Typography / Colour / Corners), under the section's own fields: one folded row per
 * group with a chevron, as Figma 1229:163's "Color and spacing" and "Custom CSS" rows.
 */
export default function SectionSettingsGroups({
  field,
  value,
  onChange,
}: SectionSettingsGroupsProps) {
  // Event handlers
  const handleChange = (group: string, key: string, next: unknown) => {
    const current = (value[group] ?? {}) as Record<string, unknown>
    onChange({ ...value, [group]: { ...current, [key]: next } })
  }
  const handlePatch = (group: string, patch: Record<string, unknown>) => {
    const current = (value[group] ?? {}) as Record<string, unknown>
    onChange({ ...value, [group]: { ...current, ...patch } })
  }

  // Render logic
  const groups = Object.entries((field.objectFields ?? {}) as Record<string, GroupField>)

  return (
    <>
      {groups.map(([key, group]) => (
        <FoldedGroup key={key} title={group.label ?? key}>
          <SettingsGroupBody
            group={key}
            fields={group.objectFields ?? {}}
            value={(value[key] ?? {}) as Record<string, unknown>}
            onChange={(subKey, next) => handleChange(key, subKey, next)}
            onPatch={(patch) => handlePatch(key, patch)}
          />
        </FoldedGroup>
      ))}
    </>
  )
}
