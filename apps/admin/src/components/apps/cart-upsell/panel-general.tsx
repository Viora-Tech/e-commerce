'use client'

import type { CartDrawerConfig } from '@commerce/core/cart-upsell'
import { Input } from '@commerce/ui/shadcn/input'
import { Slider } from '@commerce/ui/shadcn/slider'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import SwitchRow from '@/components/fields/switch-row'
import { cartUpsellContent } from '@/data/cart-upsell'
import { useCopy } from '@/hooks/use-copy'
import EditorField from './editor-field'
import type { ConfigPatch } from './editor-state'

type PanelGeneralProps = {
  section: 'settings' | 'announcement' | 'lineItems'
  config: CartDrawerConfig
  onChange: (patch: ConfigPatch) => void
}

type Settings = CartDrawerConfig['settings']

const first = (v: number | readonly number[]): number =>
  Array.isArray(v) ? (v[0] as number) : (v as number)

/** The drawer's own settings (side, style, size, words), the announcement, and cart items. */
export default function PanelGeneral({ section, config, onChange }: PanelGeneralProps) {
  // Hooks
  const { fields: copy } = useCopy(cartUpsellContent)

  // Event handlers
  const handleSettings = (patch: Partial<Settings>) =>
    onChange((c) => ({ ...c, settings: { ...c.settings, ...patch } }))

  const handleLines = (patch: Partial<CartDrawerConfig['lineItems']>) =>
    onChange((c) => ({ ...c, lineItems: { ...c.lineItems, ...patch } }))

  // Early returns
  if (section === 'announcement') {
    return (
      <EditorField id="cu-announcement" label={copy.announcement} help={copy.announcementHelp}>
        <Textarea
          id="cu-announcement"
          rows={2}
          maxLength={200}
          value={config.announcement.text}
          onChange={(e) => onChange((c) => ({ ...c, announcement: { text: e.target.value } }))}
        />
      </EditorField>
    )
  }
  if (section === 'lineItems') {
    return (
      <div className="flex flex-col gap-3">
        <SwitchRow
          label={copy.variantSwitch}
          checked={config.lineItems.variantSwitch}
          onChange={(on) => handleLines({ variantSwitch: on })}
        />
        <SwitchRow
          label={copy.compareAt}
          checked={config.lineItems.compareAt}
          onChange={(on) => handleLines({ compareAt: on })}
        />
        <SwitchRow
          label={copy.lineSavings}
          checked={config.lineItems.lineSavings}
          onChange={(on) => handleLines({ lineSavings: on })}
        />
      </div>
    )
  }

  // Render logic
  const s = config.settings
  return (
    <div className="flex flex-col gap-4">
      <EditorField id="cu-position" label={copy.position}>
        <ToggleGroup
          variant="segmented"
          aria-label={copy.position}
          value={[s.position]}
          onValueChange={(v) =>
            (v[0] === 'left' || v[0] === 'right') && handleSettings({ position: v[0] })
          }
        >
          <ToggleGroupItem value="right" className="px-3">
            {copy.right}
          </ToggleGroupItem>
          <ToggleGroupItem value="left" className="px-3">
            {copy.left}
          </ToggleGroupItem>
        </ToggleGroup>
      </EditorField>
      <SwitchRow
        label={copy.openOnAdd}
        checked={s.openOnAdd}
        onChange={(on) => handleSettings({ openOnAdd: on })}
      />
      <EditorField id="cu-style" label={copy.style}>
        <ToggleGroup
          variant="segmented"
          aria-label={copy.style}
          value={[s.style]}
          onValueChange={(v) =>
            (v[0] === 'attached' || v[0] === 'floating') && handleSettings({ style: v[0] })
          }
        >
          <ToggleGroupItem value="attached" className="px-3">
            {copy.attached}
          </ToggleGroupItem>
          <ToggleGroupItem value="floating" className="px-3">
            {copy.floating}
          </ToggleGroupItem>
        </ToggleGroup>
      </EditorField>
      <EditorField id="cu-width" label={`${copy.width} · ${copy.rem(s.widthRem)}`}>
        <Slider
          aria-label={copy.width}
          min={20}
          max={36}
          step={1}
          value={[s.widthRem]}
          onValueChange={(v) => handleSettings({ widthRem: first(v) })}
        />
      </EditorField>
      <EditorField id="cu-radius" label={`${copy.radius} · ${copy.rem(s.radiusRem)}`}>
        <Slider
          aria-label={copy.radius}
          min={0}
          max={1.5}
          step={0.125}
          value={[s.radiusRem]}
          onValueChange={(v) => handleSettings({ radiusRem: first(v) })}
        />
      </EditorField>
      <EditorField id="cu-title" label={copy.title}>
        <Input
          id="cu-title"
          maxLength={60}
          value={s.title}
          onChange={(e) => handleSettings({ title: e.target.value })}
        />
      </EditorField>
      <SwitchRow
        label={copy.showCount}
        checked={s.showCount}
        onChange={(on) => handleSettings({ showCount: on })}
      />
      <EditorField id="cu-empty-title" label={copy.emptyTitle}>
        <Input
          id="cu-empty-title"
          maxLength={80}
          value={s.emptyTitle}
          onChange={(e) => handleSettings({ emptyTitle: e.target.value })}
        />
      </EditorField>
      <EditorField id="cu-empty-button" label={copy.emptyButton}>
        <Input
          id="cu-empty-button"
          maxLength={40}
          value={s.emptyButton}
          onChange={(e) => handleSettings({ emptyButton: e.target.value })}
        />
      </EditorField>
      <EditorField id="cu-empty-url" label={copy.emptyUrl}>
        <Input
          id="cu-empty-url"
          maxLength={200}
          value={s.emptyUrl}
          onChange={(e) => handleSettings({ emptyUrl: e.target.value })}
        />
      </EditorField>
    </div>
  )
}
