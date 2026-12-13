'use client'

import { editorGlyphs } from '@commerce/ui/icons'
import { Switch } from '@commerce/ui/shadcn/switch'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import { alignGlyphs, segmentLayout } from '@/lib/customize-segments'
import FieldFrame from './field-frame'
import SettingsSegmented from './settings-segmented'

type Option = { label: string; value: string | number | boolean | undefined | null | object }

type CustomizeRadioFieldProps = {
  /** `section`: a Blocks theme setting, drawn as Shopify's compact row. */
  field: { label?: string; options: readonly Option[]; section?: string }
  value: Option['value']
  onChange: (value: Option['value']) => void
  id?: string
  readOnly?: boolean
  name: string
}

/**
 * Puck's `radio` field: a real switch for a plain true/false pair (our
 * `yesNo()` fields and the like), a segmented control for everything else up
 * to 4 options — which, in this app's fields, is everything else.
 */
export default function CustomizeRadioField({
  field,
  value,
  onChange,
  id,
  readOnly,
  name,
}: CustomizeRadioFieldProps) {
  // Render logic
  const label = field.label ?? name
  const isBooleanPair =
    field.options.length === 2 && field.options.every((o) => typeof o.value === 'boolean')

  if (isBooleanPair) {
    const checked = value === true
    const current = field.options.find((o) => o.value === value)
    return (
      <FieldFrame label={label} htmlFor={id} inline>
        <span className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">{current?.label}</span>
          <Switch
            id={id}
            checked={checked}
            disabled={readOnly}
            onCheckedChange={(next) => onChange(next)}
          />
        </span>
      </FieldFrame>
    )
  }

  // Plain choices (every segmented control in the panel): the same control as Theme settings
  // (Preview mode), the chosen option raised on a card. `segmentLayout` decides, for all of them,
  // whether alignment choices show as icons and whether the control fits beside its label (a
  // Blocks theme setting's compact row) or goes on its own row under it.
  const plain = field.options.every(
    (o) => typeof o.value === 'string' || typeof o.value === 'number',
  )
  if (plain) {
    const layout = segmentLayout(field.options)
    const glyphs = alignGlyphs(field.options)
    const options = field.options.map((o, i) => {
      const glyph = glyphs?.[i]
      return {
        label: o.label,
        value: o.value as string | number,
        icon: glyph ? editorGlyphs[glyph] : undefined,
      }
    })
    return (
      <FieldFrame label={label} compact={Boolean(field.section) && layout !== 'stacked'}>
        <SettingsSegmented
          label={label}
          hideLabel
          options={options}
          value={(value ?? options[0]?.value ?? '') as string | number}
          onChange={(next) => !readOnly && onChange(next)}
        />
      </FieldFrame>
    )
  }

  const stringValue = value === undefined || value === null ? '' : String(value)
  return (
    <FieldFrame label={label}>
      <ToggleGroup
        variant="segmented"
        id={id}
        value={[stringValue]}
        disabled={readOnly}
        className="w-full"
        onValueChange={(values) => {
          const option = field.options.find((o) => String(o.value) === String(values[0]))
          if (option) onChange(option.value)
        }}
      >
        {field.options.map((o) => (
          <ToggleGroupItem key={String(o.value)} value={String(o.value)} className="flex-1">
            {o.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </FieldFrame>
  )
}
