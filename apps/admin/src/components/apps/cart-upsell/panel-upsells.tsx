'use client'

import type { CartDrawerConfig } from '@commerce/core/cart-upsell'
import { Input } from '@commerce/ui/shadcn/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import AppliesToPicker from '@/components/discounts/applies-to-picker'
import MoneyInput from '@/components/fields/money-input'
import SwitchRow from '@/components/fields/switch-row'
import { cartUpsellContent } from '@/data/cart-upsell'
import { cartUpsellExtrasContent } from '@/data/cart-upsell-extras'
import { useCopy } from '@/hooks/use-copy'
import AutoDiscountField from './auto-discount-field'
import EditorField from './editor-field'
import { type ConfigPatch, paiseToRupees, rupeesToPaise } from './editor-state'
import UpsellGapFields from './upsell-gap-fields'
import UpsellRulesCard from './upsell-rules-card'

type PanelUpsellsProps = {
  config: CartDrawerConfig
  onChange: (patch: ConfigPatch) => void
}

type Upsells = CartDrawerConfig['upsells']
const TRIGGERS = ['all', 'products', 'collections'] as const

/**
 * Upsells: picked for the cart automatically or the merchant's own list, when to show them,
 * how many and how, the empty-cart slot, and an optional discount on picked products.
 */
export default function PanelUpsells({ config, onChange }: PanelUpsellsProps) {
  // Hooks
  const { upsells: copy } = useCopy(cartUpsellContent)
  const { upsellsPlace: place } = useCopy(cartUpsellExtrasContent)

  // Event handlers
  const handle = (patch: Partial<Upsells>) =>
    onChange((c) => ({ ...c, upsells: { ...c.upsells, ...patch } }))

  const handleDiscountKind = (v: string | null) => {
    if (v === null) return
    handle({
      discount:
        v === 'percent'
          ? { method: 'percent', value: 1000 }
          : v === 'fixed'
            ? { method: 'fixed', value: 5_000 }
            : null,
    })
  }

  // Render logic
  const u = config.upsells
  return (
    <div className="flex flex-col gap-4">
      <EditorField
        id="cu-up-mode"
        label={copy.mode}
        help={u.mode === 'auto' ? copy.autoHelp : undefined}
      >
        <ToggleGroup
          variant="segmented"
          aria-label={copy.mode}
          value={[u.mode]}
          onValueChange={(v) => (v[0] === 'auto' || v[0] === 'manual') && handle({ mode: v[0] })}
        >
          <ToggleGroupItem value="auto" className="px-3">
            {copy.auto}
          </ToggleGroupItem>
          <ToggleGroupItem value="manual" className="px-3">
            {copy.manual}
          </ToggleGroupItem>
        </ToggleGroup>
      </EditorField>
      {u.mode === 'manual' ? (
        <div className="flex flex-col gap-2">
          <p className="text-body">{copy.products}</p>
          <AppliesToPicker
            kind="products"
            ids={u.productIds}
            onChange={(n) => handle({ productIds: n.ids.slice(0, 12) })}
          />
        </div>
      ) : (
        <UpsellRulesCard rules={u.rules} onChange={(rules) => handle({ rules })} />
      )}
      <EditorField id="cu-up-trigger" label={copy.trigger}>
        <Select
          value={u.trigger}
          onValueChange={(v) =>
            v !== null && handle({ trigger: v as Upsells['trigger'], triggerIds: [] })
          }
        >
          <SelectTrigger id="cu-up-trigger">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TRIGGERS.map((t) => (
              <SelectItem key={t} value={t}>
                {copy.triggers[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </EditorField>
      {u.trigger !== 'all' ? (
        <AppliesToPicker
          kind={u.trigger}
          ids={u.triggerIds}
          onChange={(n) => handle({ triggerIds: n.ids })}
        />
      ) : null}
      <EditorField id="cu-up-limit" label={copy.limit}>
        <Input
          id="cu-up-limit"
          type="number"
          min={1}
          max={6}
          value={u.limit}
          onChange={(e) =>
            handle({ limit: Math.min(6, Math.max(1, Math.round(Number(e.target.value) || 1))) })
          }
        />
      </EditorField>
      <EditorField id="cu-up-layout" label={copy.layout}>
        <ToggleGroup
          variant="segmented"
          aria-label={copy.layout}
          value={[u.layout]}
          onValueChange={(v) =>
            (v[0] === 'carousel' || v[0] === 'list') && handle({ layout: v[0] })
          }
        >
          <ToggleGroupItem value="carousel" className="px-3">
            {copy.carousel}
          </ToggleGroupItem>
          <ToggleGroupItem value="list" className="px-3">
            {copy.list}
          </ToggleGroupItem>
        </ToggleGroup>
      </EditorField>
      <EditorField id="cu-up-place" label={place.placement} help={place.sideHelp}>
        <ToggleGroup
          variant="segmented"
          aria-label={place.placement}
          value={[u.placement]}
          onValueChange={(v) =>
            (v[0] === 'inside' || v[0] === 'side') && handle({ placement: v[0] })
          }
        >
          <ToggleGroupItem value="inside" className="px-3">
            {place.inside}
          </ToggleGroupItem>
          <ToggleGroupItem value="side" className="px-3">
            {place.side}
          </ToggleGroupItem>
        </ToggleGroup>
      </EditorField>
      <SwitchRow
        label={place.showRating}
        description={place.showRatingHelp}
        checked={u.showRating}
        onChange={(on) => handle({ showRating: on })}
      />
      <EditorField id="cu-up-title" label={copy.title}>
        <Input
          id="cu-up-title"
          maxLength={60}
          value={u.title}
          onChange={(e) => handle({ title: e.target.value })}
        />
      </EditorField>
      <EditorField id="cu-up-button" label={copy.buttonText}>
        <Input
          id="cu-up-button"
          maxLength={24}
          value={u.buttonText}
          onChange={(e) => handle({ buttonText: e.target.value })}
        />
      </EditorField>
      <SwitchRow
        label={copy.hideInCart}
        checked={u.hideInCart}
        onChange={(on) => handle({ hideInCart: on })}
      />
      <UpsellGapFields upsells={u} onChange={handle} />
      {u.mode === 'manual' ? (
        <EditorField id="cu-up-discount" label={copy.discount} help={copy.discountHelp}>
          <Select value={u.discount?.method ?? 'none'} onValueChange={handleDiscountKind}>
            <SelectTrigger id="cu-up-discount">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{copy.none}</SelectItem>
              <SelectItem value="percent">{copy.percentOff}</SelectItem>
              <SelectItem value="fixed">{copy.amountOff}</SelectItem>
            </SelectContent>
          </Select>
          {u.discount?.method === 'percent' ? (
            <Input
              aria-label={copy.percentOff}
              type="number"
              min={1}
              max={100}
              value={u.discount.value / 100}
              onChange={(e) =>
                handle({
                  discount: {
                    method: 'percent',
                    value: Math.min(10_000, Math.max(1, Math.round(Number(e.target.value) * 100))),
                  },
                })
              }
            />
          ) : null}
          {u.discount?.method === 'fixed' ? (
            <MoneyInput
              value={paiseToRupees(u.discount.value)}
              onChange={(v) =>
                handle({
                  discount: {
                    method: 'fixed',
                    value: rupeesToPaise(v) ?? u.discount?.value ?? 5_000,
                  },
                })
              }
            />
          ) : null}
        </EditorField>
      ) : (
        <AutoDiscountField upsells={u} onChange={handle} />
      )}
    </div>
  )
}
