'use client'

import {
  type CartDrawerConfig,
  DESIGN_PALETTES,
  DESIGN_PRESETS,
  type DesignPreset,
  designFromPreset,
} from '@commerce/core/cart-upsell'
import { Slider } from '@commerce/ui/shadcn/slider'
import { cartUpsellContent } from '@/data/cart-upsell'
import { useCopy } from '@/hooks/use-copy'
import ColorField from './color-field'
import type { ConfigPatch } from './editor-state'
import PresetSwatch from './preset-swatch'

type PanelDesignProps = {
  config: CartDrawerConfig
  onChange: (patch: ConfigPatch) => void
}

type ColourKey =
  | 'background'
  | 'text'
  | 'muted'
  | 'line'
  | 'accent'
  | 'accentText'
  | 'savings'
  | 'bar'
  | 'overlay'

const COLOURS: ColourKey[] = [
  'background',
  'text',
  'muted',
  'line',
  'accent',
  'accentText',
  'savings',
  'bar',
  'overlay',
]

/** The Design tab: a look to start from, every colour, and how strongly the page dims. */
export default function PanelDesign({ config, onChange }: PanelDesignProps) {
  // Hooks
  const copy = useCopy(cartUpsellContent)

  // Event handlers
  const handlePreset = (preset: DesignPreset) =>
    onChange((c) => ({ ...c, design: designFromPreset(preset, c.design) }))

  const handleColour = (key: ColourKey, hex: string) =>
    onChange((c) => ({ ...c, design: { ...c.design, preset: 'custom', [key]: hex } }))

  const handleOpacity = (v: number | readonly number[]) => {
    const n = Array.isArray(v) ? (v[0] as number) : (v as number)
    onChange((c) => ({ ...c, design: { ...c.design, overlayOpacity: n } }))
  }

  // Render logic
  const d = config.design
  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-2">
        <h3 className="text-body-strong">{copy.design.presets}</h3>
        <div className="grid grid-cols-3 gap-2">
          {DESIGN_PRESETS.map((p) => (
            <PresetSwatch
              key={p}
              name={copy.setup.presets[p]}
              palette={DESIGN_PALETTES[p]}
              selected={d.preset === p}
              onPick={() => handlePreset(p)}
            />
          ))}
        </div>
        <p className="text-caption text-muted-foreground">{copy.design.readable}</p>
      </section>
      <section className="flex flex-col gap-2.5">
        <h3 className="text-body-strong">{copy.design.colours}</h3>
        {COLOURS.map((k) => (
          <ColorField
            key={`${k}-${d[k]}`}
            id={`cu-colour-${k}`}
            label={copy.design[k]}
            value={d[k]}
            onChange={(hex) => handleColour(k, hex)}
          />
        ))}
      </section>
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="text-body-strong">{copy.design.overlayOpacity}</h3>
          <span className="text-caption text-muted-foreground">
            {copy.design.percent(d.overlayOpacity)}
          </span>
        </div>
        <Slider
          aria-label={copy.design.overlayOpacity}
          min={0}
          max={90}
          step={5}
          value={[d.overlayOpacity]}
          onValueChange={handleOpacity}
        />
      </section>
    </div>
  )
}
