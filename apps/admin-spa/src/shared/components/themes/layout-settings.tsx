'use client'

import type { BlocksTokens, Theme } from '@commerce/core/theme'
import SwitchRow from '@/components/fields/switch-row'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import SliderField from './customize/slider-field'

type LayoutSettingsProps = {
  theme: Theme
  onChange: (next: Theme) => void
}

/**
 * Page width, section rhythm, section corners, section animations, input radius and border weight, as sliders with
 * their number beside them (Figma "Editor sidebars · Shopify copy", frame 4); a Blocks theme's
 * own border width and corner radius follow (they were the old "Blocks style" block).
 */
export default function LayoutSettings({ theme, onChange }: LayoutSettingsProps) {
  // Hooks
  const copy = useCopy(themesContent)

  // Helpers
  const setLayout = (patch: Partial<Theme['layout']>) =>
    onChange({ ...theme, layout: { ...theme.layout, ...patch } })
  const setShape = (patch: Partial<Theme['shape']>) =>
    onChange({ ...theme, shape: { ...theme.shape, ...patch } })
  const setBlocks = (patch: Partial<BlocksTokens>) => {
    if (theme.blocks) onChange({ ...theme, blocks: { ...theme.blocks, ...patch } })
  }

  // Render logic
  return (
    <>
      <SliderField
        label={copy.layout.pageWidth}
        value={theme.layout.pageWidth}
        min={960}
        max={1920}
        step={20}
        unit="px"
        onChange={(pageWidth) => setLayout({ pageWidth })}
      />
      <SliderField
        label={copy.layout.sectionSpacing}
        value={theme.layout.sectionSpacing}
        min={0.5}
        max={1.5}
        step={0.05}
        unit="×"
        onChange={(sectionSpacing) => setLayout({ sectionSpacing })}
      />
      <SwitchRow
        label={copy.layout.roundedSections}
        checked={theme.roundedSections}
        onChange={(roundedSections) => onChange({ ...theme, roundedSections })}
        weight="normal"
      />
      <SwitchRow
        label={copy.layout.animations}
        description={copy.layout.animationsHelp}
        checked={theme.layout.animations !== false}
        onChange={(animations) => setLayout({ animations })}
        weight="normal"
      />
      <SliderField
        label={copy.layout.inputRadius}
        value={theme.shape.inputRadius}
        min={0}
        max={40}
        step={1}
        unit="px"
        onChange={(inputRadius) => setShape({ inputRadius })}
      />
      <SliderField
        label={copy.layout.borderWidth}
        value={theme.shape.borderWidth}
        min={0}
        max={4}
        step={1}
        unit="px"
        onChange={(borderWidth) => setShape({ borderWidth })}
      />
      {theme.blocks ? (
        <>
          <SliderField
            label={copy.blocksStyle.blockBorderWidth}
            value={theme.blocks.borderWidth}
            min={0}
            max={4}
            step={1}
            unit="px"
            onChange={(borderWidth) => setBlocks({ borderWidth })}
          />
          <SliderField
            label={copy.blocksStyle.blockRadius}
            value={theme.blocks.radius}
            min={0}
            max={32}
            step={1}
            unit="px"
            onChange={(radius) => setBlocks({ radius })}
          />
        </>
      ) : null}
    </>
  )
}
