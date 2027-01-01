'use client'

import {
  type CartBreakOffer,
  type CartBreakTier,
  MAX_BREAK_TIERS,
} from '@commerce/core/cart-upsell'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import AppliesToPicker from '@/components/discounts/applies-to-picker'
import SwitchRow from '@/components/fields/switch-row'
import { cartUpsellExtrasContent } from '@/data/cart-upsell-extras'
import { useCopy } from '@/hooks/use-copy'
import EditorField from './editor-field'

type BreakOfferEditorProps = {
  offer: CartBreakOffer
  onChange: (next: CartBreakOffer) => void
  onRemove: () => void
}

/** A whole number between `min` and `max` from an input. */
const intIn = (text: string, min: number, max: number): number =>
  Math.min(max, Math.max(min, Math.round(Number(text) || min)))

/**
 * One quantity break offer: the products it covers (counted together), its heading and two to
 * four bars, each a quantity, a percent off, a label and at most one "Most popular". Publish
 * writes one automatic discount per bar with a discount.
 */
export default function BreakOfferEditor({ offer, onChange, onRemove }: BreakOfferEditorProps) {
  // Hooks
  const {
    offers: { breaks: copy },
  } = useCopy(cartUpsellExtrasContent)

  // Event handlers
  const handleTier = (i: number, patch: Partial<CartBreakTier>) =>
    onChange({
      ...offer,
      tiers: offer.tiers.map((t, n) =>
        n === i ? { ...t, ...patch } : patch.popular ? { ...t, popular: false } : t,
      ),
    })

  const handleAddTier = () => {
    const top = offer.tiers.reduce((n, t) => Math.max(n, t.quantity), 0)
    onChange({
      ...offer,
      tiers: [
        ...offer.tiers,
        {
          quantity: top + 1,
          percent: 1500,
          label: copy.defaultLabel(top + 1),
          popular: false,
          discountId: null,
        },
      ],
    })
  }

  // Render logic
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-line p-3">
      <div className="flex items-center justify-between gap-2">
        <EditorField id={`cu-break-h-${offer.id}`} label={copy.heading}>
          <Input
            id={`cu-break-h-${offer.id}`}
            maxLength={60}
            value={offer.title}
            onChange={(e) => onChange({ ...offer, title: e.target.value })}
          />
        </EditorField>
        <Button variant="ghost" size="sm" onClick={onRemove}>
          {copy.remove}
        </Button>
      </div>
      <div className="flex flex-col gap-2">
        <p className="text-body">{copy.products}</p>
        <AppliesToPicker
          kind="products"
          ids={offer.productIds}
          onChange={(n) => onChange({ ...offer, productIds: n.ids.slice(0, 50) })}
        />
        <p className="text-caption text-muted-foreground">{copy.productsHelp}</p>
      </div>
      {offer.tiers.map((t, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: bars have no id, and a quantity key would remount the field while typing
        <div key={`${offer.id}-${i}`} className="flex flex-col gap-2 rounded-md bg-muted p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-body-strong">{copy.tier(i + 1)}</p>
            {offer.tiers.length > 2 ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onChange({ ...offer, tiers: offer.tiers.filter((_, n) => n !== i) })}
              >
                {copy.removeTier}
              </Button>
            ) : null}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <EditorField id={`cu-break-q-${offer.id}-${i}`} label={copy.quantity}>
              <Input
                id={`cu-break-q-${offer.id}-${i}`}
                type="number"
                min={1}
                max={100}
                value={t.quantity}
                onChange={(e) => handleTier(i, { quantity: intIn(e.target.value, 1, 100) })}
              />
            </EditorField>
            <EditorField id={`cu-break-p-${offer.id}-${i}`} label={copy.percent}>
              <Input
                id={`cu-break-p-${offer.id}-${i}`}
                type="number"
                min={0}
                max={90}
                value={t.percent / 100}
                onChange={(e) => handleTier(i, { percent: intIn(e.target.value, 0, 90) * 100 })}
              />
            </EditorField>
          </div>
          <EditorField id={`cu-break-l-${offer.id}-${i}`} label={copy.label}>
            <Input
              id={`cu-break-l-${offer.id}-${i}`}
              maxLength={40}
              value={t.label}
              onChange={(e) => handleTier(i, { label: e.target.value })}
            />
          </EditorField>
          <SwitchRow
            label={copy.popular}
            checked={t.popular}
            onChange={(on) => handleTier(i, { popular: on })}
          />
        </div>
      ))}
      {offer.tiers.length < MAX_BREAK_TIERS ? (
        <Button variant="outline" onClick={handleAddTier}>
          {copy.addTier}
        </Button>
      ) : null}
    </div>
  )
}
