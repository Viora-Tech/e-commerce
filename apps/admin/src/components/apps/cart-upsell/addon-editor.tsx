'use client'

import type { CartAddon } from '@commerce/core/cart-upsell'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { NativeSelect, NativeSelectOption } from '@commerce/ui/shadcn/native-select'
import AppliesToPicker from '@/components/discounts/applies-to-picker'
import { cartUpsellExtrasContent } from '@/data/cart-upsell-extras'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import EditorField from './editor-field'

type AddonEditorProps = {
  addon: CartAddon
  onChange: (next: CartAddon) => void
  onRemove: () => void
}

const KINDS = ['protection', 'gift_wrap', 'product'] as const

/** One extra: its kind, the product and option shoppers add, its label and what it covers. */
export default function AddonEditor({ addon, onChange, onRemove }: AddonEditorProps) {
  // Hooks
  const { addons: copy } = useCopy(cartUpsellExtrasContent)
  const picked = useLoad(
    () =>
      addon.productId
        ? api.cartUpsell.previewProducts({ ids: [addon.productId] })
        : Promise.resolve([]),
    [addon.productId],
  )

  // Event handlers
  const handleKind = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const kind = e.target.value as CartAddon['kind']
    onChange({ ...addon, kind, ...copy.defaults[kind] })
  }

  const handleProduct = (ids: string[]) => {
    const productId = ids.at(-1) ?? ''
    onChange({ ...addon, productId, variantId: '' })
  }

  // Render logic
  const product = picked.data?.[0]
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-line p-3">
      <div className="flex items-center justify-between gap-2">
        <EditorField id={`cu-addon-kind-${addon.id}`} label={copy.kind}>
          <NativeSelect id={`cu-addon-kind-${addon.id}`} value={addon.kind} onChange={handleKind}>
            {KINDS.map((k) => (
              <NativeSelectOption key={k} value={k}>
                {copy.kinds[k]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </EditorField>
        <Button variant="ghost" size="sm" onClick={onRemove}>
          {copy.remove}
        </Button>
      </div>
      <div className="flex flex-col gap-2">
        <p className="text-body">{copy.product}</p>
        <AppliesToPicker
          kind="products"
          ids={addon.productId ? [addon.productId] : []}
          onChange={(n) => handleProduct(n.ids)}
        />
        {product && product.variants.length > 0 ? (
          <EditorField id={`cu-addon-v-${addon.id}`} label={copy.option}>
            <NativeSelect
              id={`cu-addon-v-${addon.id}`}
              value={addon.variantId}
              onChange={(e) => onChange({ ...addon, variantId: e.target.value })}
            >
              <NativeSelectOption value="">{copy.pickProduct}</NativeSelectOption>
              {product.variants.map((v) => (
                <NativeSelectOption key={v.id} value={v.id}>
                  {v.title}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </EditorField>
        ) : (
          <p className="text-caption text-muted-foreground">{copy.pickProduct}</p>
        )}
      </div>
      <EditorField id={`cu-addon-t-${addon.id}`} label={copy.title}>
        <Input
          id={`cu-addon-t-${addon.id}`}
          maxLength={80}
          value={addon.title}
          onChange={(e) => onChange({ ...addon, title: e.target.value })}
        />
      </EditorField>
      <EditorField
        id={`cu-addon-d-${addon.id}`}
        label={copy.description}
        help={copy.descriptionHelp}
      >
        <Input
          id={`cu-addon-d-${addon.id}`}
          maxLength={200}
          value={addon.description}
          onChange={(e) => onChange({ ...addon, description: e.target.value })}
        />
      </EditorField>
    </div>
  )
}
