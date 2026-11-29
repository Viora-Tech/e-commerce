'use client'

import {
  applyLayout,
  type CartDrawerConfig,
  DRAWER_LAYOUTS,
  type DrawerLayout,
} from '@commerce/core/cart-upsell'
import { Slider } from '@commerce/ui/shadcn/slider'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import { cartUpsellContent } from '@/data/cart-upsell'
import { useCopy } from '@/hooks/use-copy'
import EditorField from './editor-field'
import type { ConfigPatch } from './editor-state'
import LayoutCard from './layout-card'

type PanelDesignProps = {
  config: CartDrawerConfig
  onChange: (patch: ConfigPatch) => void
}

type Settings = CartDrawerConfig['settings']

const first = (v: number | readonly number[]): number =>
  Array.isArray(v) ? (v[0] as number) : (v as number)

/**
 * The Design row: the layout, attached or floating, width, corner radius and how strongly the
 * page dims. No colours: the drawer takes the theme's colours, fonts and buttons (owner,
 * 29 Nov 2026).
 */
export default function PanelDesign({ config, onChange }: PanelDesignProps) {
  // Hooks
  const copy = useCopy(cartUpsellContent)

  // Event handlers
  const handleLayout = (layout: DrawerLayout) => onChange((c) => applyLayout(c, layout))

  const handleSettings = (patch: Partial<Settings>) =>
    onChange((c) => ({ ...c, settings: { ...c.settings, ...patch } }))

  const handleOpacity = (v: number | readonly number[]) =>
    onChange((c) => ({ ...c, design: { ...c.design, overlayOpacity: first(v) } }))

  // Render logic
  const s = config.settings
  const f = copy.fields
  return (
    <div className="flex flex-col gap-5">
      <p className="rounded-md bg-muted px-3 py-2 text-caption text-muted-foreground">
        {copy.design.fromTheme}
      </p>
      <section className="flex flex-col gap-2">
        <h3 className="text-body-strong">{copy.design.layout}</h3>
        <div className="grid grid-cols-2 gap-2">
          {DRAWER_LAYOUTS.map((l) => (
            <LayoutCard
              key={l}
              layout={l}
              name={copy.setup.layouts[l].title}
              selected={s.layout === l}
              onPick={() => handleLayout(l)}
            />
          ))}
        </div>
      </section>
      <EditorField id="cu-style" label={f.style}>
        <ToggleGroup
          variant="segmented"
          aria-label={f.style}
          value={[s.style]}
          onValueChange={(v) =>
            (v[0] === 'attached' || v[0] === 'floating') && handleSettings({ style: v[0] })
          }
        >
          <ToggleGroupItem value="attached" className="px-3">
            {f.attached}
          </ToggleGroupItem>
          <ToggleGroupItem value="floating" className="px-3">
            {f.floating}
          </ToggleGroupItem>
        </ToggleGroup>
      </EditorField>
      <EditorField id="cu-width" label={`${f.width} · ${f.rem(s.widthRem)}`}>
        <Slider
          aria-label={f.width}
          min={20}
          max={36}
          step={1}
          value={[s.widthRem]}
          onValueChange={(v) => handleSettings({ widthRem: first(v) })}
        />
      </EditorField>
      <EditorField id="cu-radius" label={`${f.radius} · ${f.rem(s.radiusRem)}`}>
        <Slider
          aria-label={f.radius}
          min={0}
          max={1.5}
          step={0.125}
          value={[s.radiusRem]}
          onValueChange={(v) => handleSettings({ radiusRem: first(v) })}
        />
      </EditorField>
      <EditorField
        id="cu-dim"
        label={`${copy.design.overlayOpacity} · ${copy.design.percent(config.design.overlayOpacity)}`}
      >
        <Slider
          aria-label={copy.design.overlayOpacity}
          min={0}
          max={90}
          step={5}
          value={[config.design.overlayOpacity]}
          onValueChange={handleOpacity}
        />
      </EditorField>
    </div>
  )
}
