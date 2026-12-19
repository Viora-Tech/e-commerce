'use client'

import { editorGlyphs } from '@commerce/ui/icons'
import { Switch } from '@commerce/ui/shadcn/switch'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import { alignGlyphs, segmentsFit, segmentsInline } from '@/lib/customize-segments'
import CustomizeSelectField from './customize-select-field'
import FieldFrame from './field-frame'
import FilterLayoutSketch from './filter-layout-sketch'
import FiltersPageLink from './filters-page-link'
import SettingsSegmented from './settings-segmented'
import SketchTiles from './sketch-tiles'

type Option = { label: string; value: string | number | boolean | undefined | null | object }

type CustomizeRadioFieldProps = {
  /**
   * `unset`: what the setting does on blocks saved before it existed.
   * `sketches`: the choices as small drawings. `linkAfter`: a link to the settings page under it.
   * `section`: a Blocks theme setting, drawn as Shopify's compact row.
   */
  field: {
    label?: string
    options: readonly Option[]
    section?: string
    unset?: boolean | string
    sketches?: string
    linkAfter?: string
  }
  value: Option['value']
  onChange: (value: Option['value']) => void
  id?: string
  readOnly?: boolean
  name: string
}

/**
 * Puck's `radio` field: a real switch for a plain true/false pair (our
 * `yesNo()` fields and the like), a segmented control for other choices, and a
 * select when the labels would be cut even on a full-width row (`segmentsFit`).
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
    const checked = (value ?? field.unset) === true
    const row = (
      <FieldFrame label={label} htmlFor={id} inline>
        <span className="flex items-center gap-2">
          <Switch
            id={id}
            checked={checked}
            disabled={readOnly}
            onCheckedChange={(next) => onChange(next)}
          />
        </span>
      </FieldFrame>
    )
    if (field.linkAfter !== 'filters') return row
    return (
      <>
        {row}
        <FiltersPageLink />
      </>
    )
  }

  if (field.sketches === 'filters') {
    return (
      <SketchTiles
        label={label}
        value={String(value ?? field.options[0]?.value ?? '')}
        options={field.options.map((o) => ({
          value: String(o.value),
          label: o.label,
          sketch: <FilterLayoutSketch layout={String(o.value)} />,
        }))}
        onChange={(next) => !readOnly && onChange(next)}
      />
    )
  }

  // Plain choices (every segmented control in the panel): the same control as Theme settings
  // (Preview mode), the chosen option raised on a card. `alignGlyphs` decides whether alignment
  // choices show as icons, and `segmentsInline` (one rule for every segmented control) whether it
  // sits beside its label or on its own row under it.
  const plain = field.options.every(
    (o) => typeof o.value === 'string' || typeof o.value === 'number',
  )
  if (plain && !segmentsFit(field.options)) {
    return (
      <CustomizeSelectField
        field={field}
        value={value ?? field.unset ?? field.options[0]?.value}
        onChange={onChange}
        {...(id ? { id } : {})}
        {...(readOnly ? { readOnly } : {})}
        name={name}
      />
    )
  }
  if (plain) {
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
      <FieldFrame label={label} compact={segmentsInline(label, field.options)}>
        <SettingsSegmented
          label={label}
          hideLabel
          options={options}
          value={(value ?? field.unset ?? options[0]?.value ?? '') as string | number}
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
