'use client'

import { editorGlyphs } from '@commerce/ui/icons'
import { alignGlyphs, labelFitsRow, segmentLayout } from '@/lib/customize-segments'
import FieldFrame from '../field-frame'
import SettingsSegmented from '../settings-segmented'

type PanelChoiceProps = {
  label: string
  value: string
  options: readonly { value: string; label: string }[]
  onChange: (value: string) => void
}

/**
 * A choice in a block's panel: beside its name whenever every word fits there (S, M, L and XL
 * do), else under it. Alignment choices show as icons.
 */
export default function PanelChoice({ label, value, options, onChange }: PanelChoiceProps) {
  // Render logic
  const glyphs = alignGlyphs(options)
  return (
    <FieldFrame label={label} compact={labelFitsRow(label) && segmentLayout(options) !== 'stacked'}>
      <SettingsSegmented
        label={label}
        hideLabel
        options={options.map((o, i) => {
          const glyph = glyphs?.[i]
          return { ...o, icon: glyph ? editorGlyphs[glyph] : undefined }
        })}
        value={value}
        onChange={onChange}
      />
    </FieldFrame>
  )
}
