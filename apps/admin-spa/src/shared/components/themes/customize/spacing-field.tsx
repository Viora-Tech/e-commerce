'use client'

import { Monitor, Smartphone, Tablet } from '@commerce/ui/icons'
import { useState } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { LabelGroup } from '@/lib/label-group'
import SettingsSegmented from './settings-segmented'
import SliderField from './slider-field'

type Device = 'mobile' | 'tablet' | 'desktop'
type Padding = Partial<Record<Device, number>>
type Side = 'paddingTop' | 'paddingBottom'

type SpacingFieldProps = {
  value: { paddingTop?: Padding; paddingBottom?: Padding }
  max: number
  /** One side's values for every screen size. */
  onChange: (patch: Partial<Record<Side, Padding>>) => void
}

const DEVICES = [
  { value: 'desktop' as const, icon: Monitor },
  { value: 'tablet' as const, icon: Tablet },
  { value: 'mobile' as const, icon: Smartphone },
]

/**
 * Section padding per screen size, Shopify's way (Figma "Editor sidebars · Shopify copy", frame 8):
 * "Padding" with a small device switch on its title row, then Top and Bottom, each a slider with
 * its number and px, for the chosen screen size (frame 47).
 */
export default function SpacingField({ value, max, onChange }: SpacingFieldProps) {
  // Hooks
  const copy = useCopy(customizeContent.settingsControls)
  const devices = useCopy(customizeContent.fields.breakpoints)
  const [device, setDevice] = useState<Device>('desktop')

  // Helpers
  const current = (side: Side): number => {
    const v = value[side]?.[device]
    return typeof v === 'number' ? v : 0
  }
  const set = (side: Side, next: number) => {
    onChange({ [side]: { ...value[side], [device]: Math.min(max, Math.max(0, Math.round(next))) } })
  }

  // Render logic
  const deviceOptions = DEVICES.map((d) => ({ ...d, label: devices[d.value] }))

  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <span className="text-caption leading-[1.1875rem] font-semibold text-foreground">
          {copy.padding}
        </span>
        <SettingsSegmented
          label={copy.device}
          options={deviceOptions}
          value={device}
          onChange={setDevice}
          hideLabel
          fill={false}
        />
      </div>
      <LabelGroup value={[copy.paddingTop, copy.paddingBottom]}>
        <SliderField
          label={copy.paddingTop}
          value={current('paddingTop')}
          min={0}
          max={max}
          step={1}
          unit={copy.unit}
          onChange={(next) => set('paddingTop', next)}
        />
        <SliderField
          label={copy.paddingBottom}
          value={current('paddingBottom')}
          min={0}
          max={max}
          step={1}
          unit={copy.unit}
          onChange={(next) => set('paddingBottom', next)}
        />
      </LabelGroup>
      <p className="text-xs leading-4 text-muted-foreground">{copy.paddingHelp}</p>
    </div>
  )
}
