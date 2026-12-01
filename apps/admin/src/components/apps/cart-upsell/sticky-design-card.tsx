'use client'

import {
  STICKY_DEVICES,
  STICKY_ICONS,
  STICKY_PAGES,
  STICKY_POSITIONS,
  type StickyCart,
} from '@commerce/core/cart-upsell'
import { Palette } from '@commerce/ui/icons'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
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
          <Select value={value.position} onValueChange={(v) => v !== null && handlePosition(v)}>
            <SelectTrigger id="cu-sticky-position">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STICKY_POSITIONS.map((p) => (
                <SelectItem key={p} value={p}>
                  {copy.positions[p]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </EditorField>
        <EditorField id="cu-sticky-devices" label={copy.devices}>
          <Select value={value.devices} onValueChange={(v) => v !== null && handleDevices(v)}>
            <SelectTrigger id="cu-sticky-devices">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STICKY_DEVICES.map((d) => (
                <SelectItem key={d} value={d}>
                  {copy.deviceOptions[d]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </EditorField>
        <EditorField id="cu-sticky-pages" label={copy.pages}>
          <Select value={value.pages} onValueChange={(v) => v !== null && handlePages(v)}>
            <SelectTrigger id="cu-sticky-pages">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STICKY_PAGES.map((p) => (
                <SelectItem key={p} value={p}>
                  {copy.pageOptions[p]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
