'use client'

import { type CartBundle, MAX_BUNDLE_ITEMS } from '@commerce/core/cart-upsell'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import AppliesToPicker from '@/components/discounts/applies-to-picker'
import { cartUpsellExtrasContent } from '@/data/cart-upsell-extras'
import { useCopy } from '@/hooks/use-copy'
import EditorField from './editor-field'
import OfferDiscountField from './offer-discount-field'

type BundleEditorProps = {
  bundle: CartBundle
  onChange: (next: CartBundle) => void
  onRemove: () => void
}

/**
 * One frequently-bought-together bundle: the product whose page shows it, up to three products
 * bought with it, its heading and the bundle discount (a combo deal Publish writes).
 */
export default function BundleEditor({ bundle, onChange, onRemove }: BundleEditorProps) {
  // Hooks
  const {
    offers: { bundles: copy },
  } = useCopy(cartUpsellExtrasContent)

  // Render logic
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-line p-3">
      <div className="flex items-center justify-between gap-2">
        <EditorField id={`cu-bundle-h-${bundle.id}`} label={copy.heading}>
          <Input
            id={`cu-bundle-h-${bundle.id}`}
            maxLength={60}
            value={bundle.title}
            onChange={(e) => onChange({ ...bundle, title: e.target.value })}
          />
        </EditorField>
        <Button variant="ghost" size="sm" onClick={onRemove}>
          {copy.remove}
        </Button>
      </div>
      <div className="flex flex-col gap-2">
        <p className="text-body">{copy.product}</p>
        <AppliesToPicker
          kind="products"
          ids={bundle.productId ? [bundle.productId] : []}
          onChange={(n) => onChange({ ...bundle, productId: n.ids.at(-1) ?? '' })}
        />
      </div>
      <div className="flex flex-col gap-2">
        <p className="text-body">{copy.items}</p>
        <AppliesToPicker
          kind="products"
          ids={bundle.itemIds}
          onChange={(n) =>
            onChange({
              ...bundle,
              itemIds: n.ids.filter((id) => id !== bundle.productId).slice(0, MAX_BUNDLE_ITEMS),
            })
          }
        />
        <p className="text-caption text-muted-foreground">{copy.itemsHelp}</p>
      </div>
      <OfferDiscountField
        id={`cu-bundle-d-${bundle.id}`}
        label={copy.discount}
        help={copy.discountHelp}
        value={bundle.discount}
        onChange={(discount) => onChange({ ...bundle, discount })}
      />
    </div>
  )
}
