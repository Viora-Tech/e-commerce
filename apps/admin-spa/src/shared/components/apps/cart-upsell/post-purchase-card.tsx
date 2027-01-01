'use client'

import { type CartPostPurchase, MAX_POST_PURCHASE_PRODUCTS } from '@commerce/core/cart-upsell'
import { CreditCard } from '@commerce/ui/icons'
import { Input } from '@commerce/ui/shadcn/input'
import AppliesToPicker from '@/components/discounts/applies-to-picker'
import SwitchRow from '@/components/fields/switch-row'
import DataCard from '@/components/layout/data-card'
import { TILE } from '@/components/status/tile-tone'
import { cartUpsellExtrasContent } from '@/data/cart-upsell-extras'
import { useCopy } from '@/hooks/use-copy'
import EditorField from './editor-field'
import OfferDiscountField from './offer-discount-field'
import TileTitle from './tile-title'

type PostPurchaseCardProps = {
  value: CartPostPurchase
  onChange: (next: CartPostPurchase) => void
}

/**
 * The post-purchase offer: on or off, which products, the words, the offer discount and how
 * long after the order it stays open. Cash on delivery orders not packed yet only.
 */
export default function PostPurchaseCard({ value: pp, onChange }: PostPurchaseCardProps) {
  // Hooks
  const {
    offers: { postPurchase: copy },
  } = useCopy(cartUpsellExtrasContent)

  // Event handlers
  const handle = (patch: Partial<CartPostPurchase>) => onChange({ ...pp, ...patch })

  // Render logic
  return (
    <DataCard
      title={
        <TileTitle icon={CreditCard} tone={TILE.offers}>
          {copy.title}
        </TileTitle>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-body text-muted-foreground">{copy.body}</p>
        <SwitchRow
          label={copy.enabled}
          description={copy.codOnly}
          checked={pp.enabled}
          onChange={(on) => handle({ enabled: on })}
        />
        {pp.enabled ? (
          <>
            <div className="flex flex-col gap-2">
              <p className="text-body">{copy.products}</p>
              <AppliesToPicker
                kind="products"
                ids={pp.productIds}
                onChange={(n) => handle({ productIds: n.ids.slice(0, MAX_POST_PURCHASE_PRODUCTS) })}
              />
              <p className="text-caption text-muted-foreground">{copy.productsHelp}</p>
            </div>
            <EditorField id="cu-pp-title" label={copy.heading}>
              <Input
                id="cu-pp-title"
                maxLength={80}
                value={pp.title}
                onChange={(e) => handle({ title: e.target.value })}
              />
            </EditorField>
            <EditorField id="cu-pp-body" label={copy.text}>
              <Input
                id="cu-pp-body"
                maxLength={200}
                value={pp.body}
                onChange={(e) => handle({ body: e.target.value })}
              />
            </EditorField>
            <EditorField id="cu-pp-button" label={copy.button}>
              <Input
                id="cu-pp-button"
                maxLength={30}
                value={pp.buttonText}
                onChange={(e) => handle({ buttonText: e.target.value })}
              />
            </EditorField>
            <OfferDiscountField
              id="cu-pp-discount"
              label={copy.discount}
              value={pp.discount}
              onChange={(discount) => handle({ discount })}
            />
            <EditorField id="cu-pp-window" label={copy.window}>
              <Input
                id="cu-pp-window"
                type="number"
                min={5}
                max={120}
                value={pp.windowMinutes}
                onChange={(e) =>
                  handle({
                    windowMinutes: Math.min(
                      120,
                      Math.max(5, Math.round(Number(e.target.value) || 5)),
                    ),
                  })
                }
              />
            </EditorField>
          </>
        ) : null}
      </div>
    </DataCard>
  )
}
