'use client'

import type { BlocksTokens, Theme } from '@commerce/core/theme'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import ColourField from './colour-field'
import FontPicker from './font-picker'
import RangeField from './range-field'

type BlocksStyleSettingsProps = {
  theme: Theme
  onChange: (next: Theme) => void
}

/**
 * Theme settings › Blocks style, only for a theme made from "Blocks" (shadcn Create's idea): base,
 * accent and border colours, border width, corner radius and the two fonts. They become the
 * CSS variables every group and block reads (`blocksTokenVars`), so one change restyles them all.
 */
export default function BlocksStyleSettings({ theme, onChange }: BlocksStyleSettingsProps) {
  // Hooks
  const copy = useCopy(themesContent.blocksStyle)

  // Event handlers
  const handleSet = (patch: Partial<BlocksTokens>) => {
    if (theme.blocks) onChange({ ...theme, blocks: { ...theme.blocks, ...patch } })
  }

  // Early returns
  const tokens = theme.blocks
  if (!tokens) return null

  // Render logic
  return (
    <>
      <ColourField label={copy.base} value={tokens.base} onChange={(base) => handleSet({ base })} />
      <ColourField
        label={copy.accent}
        value={tokens.accent}
        onChange={(accent) => handleSet({ accent })}
      />
      <ColourField
        label={copy.border}
        value={tokens.border}
        onChange={(border) => handleSet({ border })}
      />
      <RangeField
        label={copy.borderWidth}
        value={tokens.borderWidth}
        min={0}
        max={4}
        step={1}
        format={copy.px}
        onChange={(borderWidth) => handleSet({ borderWidth })}
      />
      <RangeField
        label={copy.radius}
        value={tokens.radius}
        min={0}
        max={32}
        step={1}
        format={copy.px}
        onChange={(radius) => handleSet({ radius })}
      />
      <FontPicker
        compact
        label={copy.headingFont}
        kind="heading"
        value={tokens.headingFont}
        onChange={(headingFont) => handleSet({ headingFont })}
      />
      <FontPicker
        compact
        label={copy.bodyFont}
        kind="body"
        value={tokens.bodyFont}
        onChange={(bodyFont) => handleSet({ bodyFont })}
      />
    </>
  )
}
