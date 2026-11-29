'use client'

import {
  STICKY_DEVICES,
  STICKY_ICONS,
  STICKY_PAGES,
  STICKY_POSITIONS,
  type StickyCart,
} from '@commerce/core/cart-upsell'
import { Palette } from '@commerce/ui/icons'
import { NativeSelect, NativeSelectOption } from '@commerce/ui/shadcn/native-select'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import SwitchRow from '@/components/fields/switch-row'
import DataCard from '@/components/layout/data-card'
import { TILE } from '@/components/status/tile-tone'
import { cartUpsellStickyContent } from '@/data/cart-upsell-sticky'
import { useCopy } from '@/hooks/use-copy'
import EditorField from './editor-field'
import TileTitle from './tile-title'

type StickyDesignCardProps = {
  value: StickyCart
  onChange: (patch: Partial<StickyCart>) => void
}

/** Upcart's Button design card: icon, position, devices, pages and the count, in our order. */
export default function StickyDesignCard({ value, onChange }: StickyDesignCardProps) {
  // Hooks
  const { design: copy } = useCopy(cartUpsellStickyContent)

  // Event handlers
  const handleIcon = (v: string[]) => {
    const next = STICKY_ICONS.find((i) => i === v[0])
    if (next) onChange({ icon: next })
  }

  const handlePosition = (v: string) => {
    const next = STICKY_POSITIONS.find((p) => p === v)
    if (next) onChange({ position: next })
  }

  const handleDevices = (v: string) => {
    const next = STICKY_DEVICES.find((d) => d === v)
    if (next) onChange({ devices: next })
  }

  const handlePages = (v: string) => {
    const next = STICKY_PAGES.find((p) => p === v)
    if (next) onChange({ pages: next })
  }

  // Render logic
  return (
    <DataCard
      title={
        <TileTitle icon={Palette} tone={TILE.design}>
          {copy.title}
        </TileTitle>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-caption text-muted-foreground">{copy.intro}</p>
        <EditorField id="cu-sticky-icon" label={copy.icon}>
          <ToggleGroup
            id="cu-sticky-icon"
            variant="segmented"
            value={[value.icon]}
            onValueChange={handleIcon}
          >
            {STICKY_ICONS.map((i) => (
              <ToggleGroupItem key={i} value={i} className="px-3">
                {copy.icons[i]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </EditorField>
        <p className="rounded-md bg-muted px-3 py-2 text-caption text-muted-foreground">
          {copy.colours}
        </p>
        <EditorField id="cu-sticky-position" label={copy.position}>
          <NativeSelect
            id="cu-sticky-position"
            value={value.position}
            onChange={(e) => handlePosition(e.target.value)}
          >
            {STICKY_POSITIONS.map((p) => (
              <NativeSelectOption key={p} value={p}>
                {copy.positions[p]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </EditorField>
        <EditorField id="cu-sticky-devices" label={copy.devices}>
          <NativeSelect
            id="cu-sticky-devices"
            value={value.devices}
            onChange={(e) => handleDevices(e.target.value)}
          >
            {STICKY_DEVICES.map((d) => (
              <NativeSelectOption key={d} value={d}>
                {copy.deviceOptions[d]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </EditorField>
        <EditorField id="cu-sticky-pages" label={copy.pages}>
          <NativeSelect
            id="cu-sticky-pages"
            value={value.pages}
            onChange={(e) => handlePages(e.target.value)}
          >
            {STICKY_PAGES.map((p) => (
              <NativeSelectOption key={p} value={p}>
                {copy.pageOptions[p]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </EditorField>
        <SwitchRow
          label={copy.showCount}
          checked={value.showCount}
          onChange={(on) => onChange({ showCount: on })}
        />
      </div>
    </DataCard>
  )
}
